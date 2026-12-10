/**
 * Gets the app's demo accounts (Landlord, Tenant, Arbiter) ready for a live demo, in one command:
 *
 *   npm run demo:sepolia      (or demo:local against `npx hardhat node`)
 *
 * 1. Sepolia: creates three demo keys once and saves them to app/.env.local (git-ignored), so the
 *    app on this machine always uses the same three accounts, whatever the browser.
 *    Locally: Hardhat's public test accounts #1–#3, which the app already uses.
 * 2. Tops each account up to DEMO_ETH (default 0.01) of gas money from the deployer.
 * 3. Gives the tenant test tUSD for deposits.
 * 4. Prepares a spare lease: signed, paid and with kitchen.jpg anchored as move-in evidence, ending
 *    LEASE_MINUTES (default 10) from now. After that the landlord's 14-day claim window is open,
 *    so the claim / dispute / ruling part of the demo can run on a real chain in class.
 *    Skip with LEASE=none.
 *
 * Safe to re-run: it only tops up what's missing, and each run prepares a fresh spare lease.
 */
import { network } from "hardhat";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Wallet } from "ethers";

const { ethers, networkName } = await network.getOrCreate();
const { chainId } = await ethers.provider.getNetwork();
const isLocal = chainId === 31337n;

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../app");
const envFile = path.join(appDir, ".env.local");

const deployments = JSON.parse(await readFile(path.join(appDir, "src/generated/deployments.json"), "utf8"));
const d = deployments[String(chainId)];
if (!d) throw new Error(`No deployment for chain ${chainId}. Deploy first.`);

// ---------------------------------------------------------------------------
// 1. The three demo accounts
// ---------------------------------------------------------------------------

/** Reads app/.env.local into ordered key/value lines, so we can update it without losing anything. */
async function readEnv(): Promise<string[]> {
  try {
    return (await readFile(envFile, "utf8")).split("\n");
  } catch {
    return [];
  }
}
function getVar(lines: string[], name: string) {
  return lines.find((l) => l.startsWith(`${name}=`))?.slice(name.length + 1).trim();
}
function setVar(lines: string[], name: string, value: string) {
  const i = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (i >= 0) lines[i] = `${name}=${value}`;
  else lines.splice(lines.at(-1) === "" ? lines.length - 1 : lines.length, 0, `${name}=${value}`);
}

let signers: [Wallet, Wallet, Wallet];
if (isLocal) {
  const [, l, t, a] = await ethers.getSigners();
  signers = [l, t, a] as unknown as [Wallet, Wallet, Wallet];
} else {
  const env = await readEnv();
  let keys = (getVar(env, "VITE_DEMO_KEYS") ?? "").split(",").filter(Boolean);
  if (keys.length !== 3) {
    keys = [0, 1, 2].map(() => ethers.Wallet.createRandom().privateKey);
    if (!env.length) env.push("# Written by `npm run demo:sepolia`. Testnet demo keys: never send real funds here.", "");
    setVar(env, "VITE_DEMO_KEYS", keys.join(","));
    console.log(`Created three demo accounts (keys saved to app/.env.local)`);
  }
  setVar(env, "VITE_NETWORK", "sepolia");
  await writeFile(envFile, env.join("\n").replace(/\n*$/, "\n"));
  signers = keys.map((k) => new ethers.Wallet(k, ethers.provider)) as [Wallet, Wallet, Wallet];
}
const [landlord, tenant, arbiter] = signers;
const roles = { Landlord: landlord, Tenant: tenant, Arbiter: arbiter };

// ---------------------------------------------------------------------------
// 2. Gas money
// ---------------------------------------------------------------------------

const [deployer] = await ethers.getSigners();
const target = ethers.parseEther(process.env.DEMO_ETH ?? "0.01");
console.log(`\n${networkName}: deployer ${deployer.address} has ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
for (const [role, s] of Object.entries(roles)) {
  const has = await ethers.provider.getBalance(s.address);
  if (has >= target) {
    console.log(`  ${role.padEnd(8)} ${s.address}  ${ethers.formatEther(has)} ETH`);
    continue;
  }
  await (await deployer.sendTransaction({ to: s.address, value: target - has })).wait();
  console.log(`  ${role.padEnd(8)} ${s.address}  topped up to ${ethers.formatEther(target)} ETH`);
}

// ---------------------------------------------------------------------------
// 3. Test stablecoin for the tenant
// ---------------------------------------------------------------------------

const token = await ethers.getContractAt("TestStablecoin", d.token);
const decimals = Number(await token.decimals());
const usd = (n: number) => ethers.parseUnits(String(n), decimals);
if (d.testToken && (await token.balanceOf(tenant.address)) < usd(5_000)) {
  await (await token.connect(tenant).faucet(usd(10_000))).wait();
}
console.log(`  Tenant holds ${ethers.formatUnits(await token.balanceOf(tenant.address), decimals)} ${await token.symbol()}`);

// ---------------------------------------------------------------------------
// 4. Spare lease (already ended), in case something goes wrong live
// ---------------------------------------------------------------------------

if (process.env.LEASE !== "none") {
  const escrow = await ethers.getContractAt("HandbackEscrow", d.escrow);
  const property = "Flat 3B, 12 Elm Street";
  const deposit = usd(1_200);
  const minutes = BigInt(process.env.LEASE_MINUTES ?? "10");
  const now = BigInt((await ethers.provider.getBlock("latest"))!.timestamp);

  // Same formula as the app (app/src/lib/offer.ts): keccak256(keccak256(property) ‖ fileHash), no file.
  const agreementHash = ethers.keccak256(ethers.concat([ethers.id(property), ethers.ZeroHash]));
  const offer = {
    landlord: landlord.address,
    tenant: tenant.address,
    arbiter: arbiter.address,
    token: d.token,
    deposit,
    endsAt: now + minutes * 60n,
    agreementHash,
    nonce: BigInt(Date.now()),
    offerExpiry: now + 7n * 86_400n,
  };
  const domain = { name: "Handback", version: "1", chainId, verifyingContract: d.escrow };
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
  const signature = await landlord.signTypedData(domain, types, offer);

  // Approve exactly the deposit, so the allowance is back to zero afterwards and the live demo
  // still shows the one-transaction permit flow.
  await (await token.connect(tenant).approve(d.escrow, deposit)).wait();
  await (await escrow.connect(tenant).createLease(offer, signature)).wait();
  const leaseId = await escrow.leaseCount();

  // Move-in photo: the same bytes the app offers as a sample file, so it shows as "on record".
  const photo = await readFile(path.join(appDir, "public/demo/kitchen.jpg"));
  await (await escrow.connect(tenant).recordEvidence(leaseId, 0, [ethers.keccak256(photo)], ["kitchen.jpg"])).wait();

  const ends = new Date(Number(offer.endsAt) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  console.log(`\nSpare lease is #${leaseId}: ${property}, 1,200 deposit paid, kitchen.jpg anchored.`);
  console.log(`It ends at ${ends}; from then the landlord can claim for 14 days.`);
}

console.log(isLocal ? "\nDone." : "\nDone. Start the app with `npm run dev` in app/ (it now uses Sepolia and these accounts).");
