/**
 * The demo scenarios from docs/SPECIFICATION.md, one test each.
 * Run on their own with `npm run scenarios`.
 *
 * Correct flows must reach the documented state; incorrect flows must revert with the
 * documented custom error, so the reason is explicit rather than a bare failure.
 */
import { expect } from "chai";
import { DAY, Outcome, Status, deployFixture, networkHelpers, openLease, signOffer, time, usd } from "./helpers/handback.js";

const { loadFixture } = networkHelpers;

describe("Spec scenarios: correct and incorrect flows", function () {
  it("1. Happy path: lease ends, landlord returns the deposit, tenant withdraws (Active -> Closed)", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);
    expect((await f.escrow.getLease(leaseId)).status).to.equal(Status.Active);

    await time.increaseTo(offer.endsAt);
    await f.escrow.connect(f.landlord).releaseDeposit(leaseId);

    const lease = await f.escrow.getLease(leaseId);
    expect(lease.status).to.equal(Status.Closed);
    expect(lease.outcome).to.equal(Outcome.ReleasedByLandlord);
    expect(lease.paidToTenant).to.equal(offer.deposit);

    await f.escrow.connect(f.tenant).withdraw(offer.token);
    expect(await f.token.balanceOf(f.tenant.address)).to.equal(usd(5_000));
    expect(await f.records.balanceOf(f.tenant.address)).to.equal(1n); // rental record minted
  });

  it("2. Damage claim + dispute + ruling: only the disputed part waits (Active -> Claimed -> Disputed -> Closed)", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);
    await time.increaseTo(offer.endsAt);

    await f.escrow.connect(f.landlord).fileClaim(leaseId, usd(400), "Scratched floorboards in the living room");
    expect((await f.escrow.getLease(leaseId)).status).to.equal(Status.Claimed);
    expect(await f.escrow.withdrawable(f.tenant.address, offer.token)).to.equal(usd(800)); // released at once

    await f.escrow.connect(f.tenant).respondToClaim(leaseId, usd(100));
    expect((await f.escrow.getLease(leaseId)).status).to.equal(Status.Disputed);

    await f.escrow.connect(f.arbiter).resolveDispute(leaseId, usd(200));
    const lease = await f.escrow.getLease(leaseId);
    expect(lease.status).to.equal(Status.Closed);
    expect(lease.outcome).to.equal(Outcome.Arbitrated);
    expect(lease.paidToTenant).to.equal(usd(1_000));
    expect(lease.paidToLandlord).to.equal(usd(200));
  });

  it("3. Unauthorized actions: only the right party can act, and the owner can never take deposits", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);
    await time.increaseTo(offer.endsAt);

    await expect(f.escrow.connect(f.stranger).releaseDeposit(leaseId))
      .to.be.revertedWithCustomError(f.escrow, "NotLandlord");
    await expect(f.escrow.connect(f.tenant).fileClaim(leaseId, usd(100), "I want my own money"))
      .to.be.revertedWithCustomError(f.escrow, "NotLandlord");

    await f.escrow.connect(f.landlord).fileClaim(leaseId, usd(400), "Broken window");
    await expect(f.escrow.connect(f.landlord).respondToClaim(leaseId, usd(400)))
      .to.be.revertedWithCustomError(f.escrow, "NotTenant");

    await f.escrow.connect(f.tenant).respondToClaim(leaseId, 0n);
    await expect(f.escrow.connect(f.landlord).resolveDispute(leaseId, 0n))
      .to.be.revertedWithCustomError(f.escrow, "NotArbiter");
    await expect(f.escrow.connect(f.tenant).resolveDispute(leaseId, usd(400)))
      .to.be.revertedWithCustomError(f.escrow, "NotArbiter");

    // The contract owner has no function that moves lease funds; withdrawing finds nothing.
    await expect(f.escrow.connect(f.owner).withdraw(offer.token))
      .to.be.revertedWithCustomError(f.escrow, "NothingToWithdraw");
  });

  it("4. Double payout: a second withdrawal reverts and a closed lease cannot be reopened", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);
    await time.increaseTo(offer.endsAt);
    await f.escrow.connect(f.landlord).releaseDeposit(leaseId);

    await f.escrow.connect(f.tenant).withdraw(offer.token);
    await expect(f.escrow.connect(f.tenant).withdraw(offer.token))
      .to.be.revertedWithCustomError(f.escrow, "NothingToWithdraw");

    // Closed is terminal: every state-changing call on it reverts.
    await expect(f.escrow.connect(f.landlord).releaseDeposit(leaseId))
      .to.be.revertedWithCustomError(f.escrow, "WrongStatus").withArgs(Status.Active, Status.Closed);
    await expect(f.escrow.connect(f.landlord).fileClaim(leaseId, usd(1), "Second try"))
      .to.be.revertedWithCustomError(f.escrow, "WrongStatus").withArgs(Status.Active, Status.Closed);
    await expect(f.escrow.connect(f.stranger).finalize(leaseId))
      .to.be.revertedWithCustomError(f.escrow, "WrongStatus").withArgs(Status.Active, Status.Closed);
  });

  it("5. Unknown lease: looking up or acting on a nonexistent ID gives an explicit LeaseNotFound", async function () {
    const f = await loadFixture(deployFixture);
    await expect(f.escrow.getLease(999n)).to.be.revertedWithCustomError(f.escrow, "LeaseNotFound").withArgs(999n);
    await expect(f.escrow.connect(f.landlord).fileClaim(999n, usd(1), "Ghost lease"))
      .to.be.revertedWithCustomError(f.escrow, "LeaseNotFound").withArgs(999n);
    await expect(f.escrow.connect(f.stranger).finalize(999n))
      .to.be.revertedWithCustomError(f.escrow, "LeaseNotFound").withArgs(999n);
  });

  it("6. Limits and deadlines: early, oversized, late and replayed actions all revert", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer, signature } = await openLease(f);

    // Replaying the same signed offer cannot open a second lease.
    await f.token.connect(f.tenant).approve(await f.escrow.getAddress(), offer.deposit);
    await expect(f.escrow.connect(f.tenant).createLease(offer, signature))
      .to.be.revertedWithCustomError(f.escrow, "NonceAlreadyUsed");

    await expect(f.escrow.connect(f.landlord).fileClaim(leaseId, usd(100), "Too early"))
      .to.be.revertedWithCustomError(f.escrow, "LeaseNotEnded");

    await time.increaseTo(offer.endsAt);
    await expect(f.escrow.connect(f.landlord).fileClaim(leaseId, offer.deposit + 1n, "More than the deposit"))
      .to.be.revertedWithCustomError(f.escrow, "InvalidAmount");

    await time.increaseTo(offer.endsAt + 14n * DAY);
    await expect(f.escrow.connect(f.landlord).fileClaim(leaseId, usd(100), "Too late"))
      .to.be.revertedWithCustomError(f.escrow, "ClaimWindowClosed");

    // Invalid offers are rejected before any money moves.
    const zero = await signOffer(f, { deposit: 0n });
    await expect(f.escrow.connect(f.tenant).createLease(zero.offer, zero.signature))
      .to.be.revertedWithCustomError(f.escrow, "ZeroDeposit");
    const past = await signOffer(f, { endsAt: BigInt(await time.latest()) - 1n });
    await expect(f.escrow.connect(f.tenant).createLease(past.offer, past.signature))
      .to.be.revertedWithCustomError(f.escrow, "InvalidEndDate");
  });

  it("7. Silent landlord: after the claim window anyone can trigger a full refund (Active -> Closed)", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);

    await time.increaseTo(offer.endsAt + 14n * DAY - 2n); // the next block lands 1s before the window closes
    await expect(f.escrow.connect(f.stranger).finalize(leaseId)).to.be.revertedWithCustomError(f.escrow, "TooEarly");

    await time.increaseTo(offer.endsAt + 14n * DAY);
    await f.escrow.connect(f.stranger).finalize(leaseId);
    const lease = await f.escrow.getLease(leaseId);
    expect(lease.status).to.equal(Status.Closed);
    expect(lease.outcome).to.equal(Outcome.NoClaimFiled);
    expect(await f.escrow.withdrawable(f.tenant.address, offer.token)).to.equal(offer.deposit);
  });

  it("8. Silent arbiter: after the ruling deadline the disputed amount splits 50/50 (Disputed -> Closed)", async function () {
    const f = await loadFixture(deployFixture);
    const { leaseId, offer } = await openLease(f);
    await time.increaseTo(offer.endsAt);
    await f.escrow.connect(f.landlord).fileClaim(leaseId, usd(300), "Carpet replacement");
    await f.escrow.connect(f.tenant).respondToClaim(leaseId, 0n);

    await time.increase(14n * DAY);
    await f.escrow.connect(f.stranger).finalize(leaseId);
    const lease = await f.escrow.getLease(leaseId);
    expect(lease.outcome).to.equal(Outcome.ArbiterTimeout);
    expect(lease.paidToTenant).to.equal(usd(900 + 150));
    expect(lease.paidToLandlord).to.equal(usd(150));
    expect((await f.escrow.arbiterStats(f.arbiter.address)).timedOut).to.equal(1n);
  });
});
