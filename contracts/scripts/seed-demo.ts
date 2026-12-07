/**
 * Local demo data. Run after deploy.ts against `npx hardhat node`:
 *
 *   npx hardhat run scripts/seed-demo.ts --network localhost
 *
 * Gives the demo accounts tUSD and creates two finished leases (so the Rental Passport
 * page has history), then leaves the chain clock at "today" for a live demo.
 *
 * Demo accounts (Hardhat's public test mnemonic — never use these keys on a real network):
 *   #1 landlord   #2 tenant   #3 arbiter   #4 second landlord
 */
import { network } from "hardhat";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { ethers, networkHelpers } = await network.getOrCreate();
const { time } = networkHelpers;
const [, landlord, tenant, arbiter, landlord2] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

const here = path.dirname(fileURLToPath(import.meta.url));
const deployments = JSON.parse(await readFile(path.resolve(here, "../../app/src/generated/deployments.json"), "utf8"));
const d = deployments[String(chainId)];
if (!d) throw new Error(`No deployment for chain ${chainId}; run deploy.ts first`);

const token = await ethers.getContractAt("TestStablecoin", d.token);
const escrow = await ethers.getContractAt("HandbackEscrow", d.escrow);
const usd = (n: number) => ethers.parseUnits(String(n), 6);
const DAY = 86_400n;

for (const s of [landlord, tenant, arbiter, landlord2]) {
  await (await token.connect(s).faucet(usd(10_000))).wait();
}
await (await token.connect(tenant).approve(d.escrow, ethers.MaxUint256)).wait();

const types = {
  LeaseOffer: [
    { name: "landlord", type: "address" },
    { name: "tenant", type: "address" },
    { name: "arbiter", type: "address" },
    { name: "token", type: "address" },
    { name: "deposit", type: "uint128" },
    { name: "endsAt", type: "uint64" },
    { name: "agreementHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "offerExpiry", type: "uint64" },
  ],
};
const domain = { name: "Handback", version: "1", chainId, verifyingContract: d.escrow };

async function openLease(signer: typeof landlord, deposit: number, label: string) {
  const now = BigInt(await time.latest());
  const offer = {
    landlord: signer.address,
    tenant: tenant.address,
    arbiter: arbiter.address,
    token: d.token,
    deposit: usd(deposit),
    // Short leases so seeding only moves the chain clock by minutes, not months.
    endsAt: now + 600n,
    agreementHash: ethers.id(label),
    nonce: BigInt(Date.now()),
    offerExpiry: now + 7n * DAY,
  };
  const sig = await signer.signTypedData(domain, types, offer);
  await (await escrow.connect(tenant).createLease(offer, sig)).wait();
  return { id: await escrow.leaseCount(), endsAt: offer.endsAt };
}

// Lease A: a clean tenancy — landlord returns everything.
const a = await openLease(landlord2, 900, "Studio, 4 Harbour Road");
await time.increaseTo(a.endsAt);
await (await escrow.connect(landlord2).releaseDeposit(a.id)).wait();
console.log(`Lease #${a.id}: returned in full`);

// Lease B: a disputed tenancy — claim 400, tenant accepts 100, arbiter awards tenant 200.
const b = await openLease(landlord, 1_200, "Flat 2, 18 Mill Lane");
await time.increaseTo(b.endsAt);
await (await escrow.connect(landlord).fileClaim(b.id, usd(400), "Scratched floorboards in the living room")).wait();
await (await escrow.connect(tenant).respondToClaim(b.id, usd(100))).wait();
await (await escrow.connect(arbiter).resolveDispute(b.id, usd(200))).wait();
console.log(`Lease #${b.id}: dispute decided by arbiter`);

for (const s of [tenant, landlord, landlord2]) {
  if ((await escrow.withdrawable(s.address, d.token)) > 0n) {
    await (await escrow.connect(s).withdraw(d.token)).wait();
  }
}
// Reset the allowance so the live demo shows the one-transaction permit flow.
await (await token.connect(tenant).approve(d.escrow, 0n)).wait();

console.log("Demo accounts:");
console.log(`  landlord  ${landlord.address}`);
console.log(`  tenant    ${tenant.address}`);
console.log(`  arbiter   ${arbiter.address}`);
