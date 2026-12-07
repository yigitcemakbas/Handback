/**
 * End-to-end tests driven the same way the web app drives the contracts:
 * real EIP-712 signatures from ethers signers, EIP-2612 permits, events, and time travel.
 */
import { expect } from "chai";
import { DAY, LEASE_OFFER_TYPES, deployFixture, ethers, networkHelpers, signOffer, signPermit, time, usd } from "./helpers/handback.js";

describe("Handback lease lifecycle", function () {
  it("off-chain offer + permit opens a lease in a single tenant transaction", async function () {
    const f = await networkHelpers.loadFixture(deployFixture);
    const { offer, signature } = await signOffer(f);
    expect(await f.token.allowance(f.tenant.address, await f.escrow.getAddress())).to.equal(0n);

    const deadline = offer.offerExpiry;
    const permit = await signPermit(f, f.tenant, offer.deposit, deadline);

    await expect(
      f.escrow
        .connect(f.tenant)
        .createLeaseWithPermit(offer, signature, deadline, permit.v, permit.r, permit.s),
    )
      .to.emit(f.escrow, "LeaseCreated")
      .withArgs(
        1n,
        f.landlord.address,
        f.tenant.address,
        f.arbiter.address,
        offer.token,
        offer.deposit,
        offer.endsAt,
        offer.agreementHash,
      );

    expect(await f.token.balanceOf(await f.escrow.getAddress())).to.equal(offer.deposit);
    expect(await f.escrow.hashOffer(offer)).to.equal(
      ethers.TypedDataEncoder.hash(
        {
          name: "Handback",
          version: "1",
          chainId: 31337n,
          verifyingContract: await f.escrow.getAddress(),
        },
        LEASE_OFFER_TYPES,
        offer,
      ),
    );
  });

  it("still opens the lease if the permit was front-run", async function () {
    const f = await networkHelpers.loadFixture(deployFixture);
    const { offer, signature } = await signOffer(f);
    const permit = await signPermit(f, f.tenant, offer.deposit, offer.offerExpiry);

    // An attacker sees the permit in the mempool and submits it first, consuming the nonce.
    await f.token
      .connect(f.stranger)
      .permit(f.tenant.address, await f.escrow.getAddress(), offer.deposit, offer.offerExpiry, permit.v, permit.r, permit.s);

    await expect(
      f.escrow
        .connect(f.tenant)
        .createLeaseWithPermit(offer, signature, offer.offerExpiry, permit.v, permit.r, permit.s),
    ).to.emit(f.escrow, "LeaseCreated");
  });

  it("walks a full dispute: claim -> partial accept -> arbiter -> withdraw -> records", async function () {
    const f = await networkHelpers.loadFixture(deployFixture);
    const { offer, signature } = await signOffer(f);
    await f.token.connect(f.tenant).approve(await f.escrow.getAddress(), offer.deposit);
    await f.escrow.connect(f.tenant).createLease(offer, signature);

    // Move-in evidence: both sides anchor a photo hash.
    const photo = ethers.keccak256(ethers.toUtf8Bytes("<bytes of living-room.jpg>"));
    await expect(f.escrow.connect(f.tenant).recordEvidence(1n, 0, [photo], ["Living room, move-in"]))
      .to.emit(f.escrow, "EvidenceRecorded")
      .withArgs(1n, f.tenant.address, 0, photo, "Living room, move-in");

    // Lease ends; landlord claims 400 of 1,200 for a damaged floor.
    await time.increaseTo(offer.endsAt);
    await expect(f.escrow.connect(f.landlord).fileClaim(1n, usd(400), "Deep scratches in the oak floor"))
      .to.emit(f.escrow, "ClaimFiled")
      .withArgs(1n, usd(400), "Deep scratches in the oak floor", usd(800));

    // Tenant accepts 100, disputes 300.
    await expect(f.escrow.connect(f.tenant).respondToClaim(1n, usd(100)))
      .to.emit(f.escrow, "ClaimAnswered")
      .withArgs(1n, usd(100), usd(300));

    // Arbiter awards 200 of the disputed 300 to the tenant.
    await expect(f.escrow.connect(f.arbiter).resolveDispute(1n, usd(200)))
      .to.emit(f.escrow, "LeaseClosed")
      .withArgs(1n, 6n /* Outcome.Arbitrated */, usd(1_000), usd(200));

    await expect(f.escrow.connect(f.tenant).withdraw(offer.token)).to.emit(f.escrow, "Withdrawn");
    await f.escrow.connect(f.landlord).withdraw(offer.token);
    expect(await f.token.balanceOf(f.tenant.address)).to.equal(usd(5_000 - 200));
    expect(await f.token.balanceOf(f.landlord.address)).to.equal(usd(200));
    expect(await f.token.balanceOf(await f.escrow.getAddress())).to.equal(0n);

    // Both parties hold a soulbound record with fully on-chain metadata.
    const [tenantRecord] = await f.records.recordsOf(f.tenant.address);
    const uri = await f.records.tokenURI(tenantRecord);
    const json = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
    expect(json.name).to.equal("Rental Record #1");
    expect(json.attributes).to.deep.include({ trait_type: "Outcome", value: "Dispute decided by arbiter" });
    const svg = Buffer.from(json.image.split(",")[1], "base64").toString();
    expect(svg).to.contain("83%"); // 1,000 of 1,200 returned
    expect(svg).to.contain("1,200.00 tUSD");

    const stats = await f.escrow.arbiterStats(f.arbiter.address);
    expect(stats.resolved).to.equal(1n);
  });

  it("refunds automatically when the landlord stays silent", async function () {
    const f = await networkHelpers.loadFixture(deployFixture);
    const { offer, signature } = await signOffer(f);
    await f.token.connect(f.tenant).approve(await f.escrow.getAddress(), offer.deposit);
    await f.escrow.connect(f.tenant).createLease(offer, signature);

    await time.increaseTo(offer.endsAt + 14n * DAY);
    await expect(f.escrow.connect(f.stranger).finalize(1n))
      .to.emit(f.escrow, "LeaseClosed")
      .withArgs(1n, 2n /* NoClaimFiled */, offer.deposit, 0n);
    expect(await f.escrow.withdrawable(f.tenant.address, offer.token)).to.equal(offer.deposit);
  });
});
