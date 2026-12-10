/**
 * Deploys RentalRecord + HandbackEscrow (+ a TestStablecoin unless STABLECOIN_ADDRESS is set)
 * and writes addresses + ABIs into the web app.
 *
 *   npm run deploy:local      (Hardhat node on 127.0.0.1:8545)
 *   npm run deploy:sepolia    (public testnet; then `npm run verify:sepolia`)
 */
import { network } from "hardhat";
import { exportToApp } from "./lib/export.js";

const { ethers, networkName } = await network.getOrCreate();
const [deployer] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();
const live = chainId !== 31337n;
const explorer = chainId === 11155111n ? "https://sepolia.etherscan.io" : undefined;
const link = (kind: "address" | "tx", value: string) => (explorer ? `  ${explorer}/${kind}/${value}` : "");

console.log(`Deploying to ${networkName} (chain ${chainId}) from ${deployer.address}`);

// --- preflight: fail early with a clear message instead of halfway through ---------------
const balance = await ethers.provider.getBalance(deployer.address);
console.log(`  Deployer balance: ${ethers.formatEther(balance)} ETH`);
if (live && balance === 0n) {
  console.error(
    `\nThe deployer has no ${networkName} ETH. Fund ${deployer.address} from a faucet ` +
      "(see README → Deploying to Sepolia) and run this again.",
  );
  process.exit(1);
}

let tokenAddress = process.env.STABLECOIN_ADDRESS;
const testToken = !tokenAddress;
if (!tokenAddress) {
  const token = await ethers.deployContract("TestStablecoin");
  await token.waitForDeployment();
  tokenAddress = await token.getAddress();
  console.log(`  TestStablecoin (tUSD)  ${tokenAddress}${link("address", tokenAddress)}`);
}

const records = await ethers.deployContract("RentalRecord");
await records.waitForDeployment();
const recordsAddress = await records.getAddress();
const deployBlock = (await records.deploymentTransaction()!.wait())!.blockNumber;
console.log(`  RentalRecord           ${recordsAddress}${link("address", recordsAddress)}`);

const escrow = await ethers.deployContract("HandbackEscrow", [recordsAddress, deployer.address, [tokenAddress]]);
await escrow.waitForDeployment();
const escrowAddress = await escrow.getAddress();
console.log(`  HandbackEscrow         ${escrowAddress}${link("address", escrowAddress)}`);

const bind = await (await records.bindEscrow(escrowAddress)).wait();
console.log(`  RentalRecord bound to escrow${link("tx", bind!.hash)}`);

await exportToApp(Number(chainId), {
  escrow: escrowAddress,
  records: recordsAddress,
  token: tokenAddress,
  owner: deployer.address,
  testToken,
  deployBlock,
});
console.log("Wrote app/src/generated/{deployments.json,abis.ts}");
if (live) console.log(`\nNext: npm run verify:${networkName}`);
