/**
 * Deploys RentalRecord + HandbackEscrow (+ a TestStablecoin unless STABLECOIN_ADDRESS is set)
 * and writes addresses + ABIs into the web app.
 *
 *   npx hardhat run scripts/deploy.ts --network localhost
 *   npx hardhat run scripts/deploy.ts --network sepolia
 */
import { network } from "hardhat";
import { exportToApp } from "./lib/export.js";

const { ethers } = await network.getOrCreate();
const [deployer] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

console.log(`Deploying to chain ${chainId} from ${deployer.address}`);

let tokenAddress = process.env.STABLECOIN_ADDRESS;
if (!tokenAddress) {
  const token = await ethers.deployContract("TestStablecoin");
  await token.waitForDeployment();
  tokenAddress = await token.getAddress();
  console.log(`  TestStablecoin (tUSD)  ${tokenAddress}`);
}

const records = await ethers.deployContract("RentalRecord");
await records.waitForDeployment();
const recordsAddress = await records.getAddress();
const deployBlock = (await records.deploymentTransaction()!.wait())!.blockNumber;
console.log(`  RentalRecord           ${recordsAddress}`);

const escrow = await ethers.deployContract("HandbackEscrow", [recordsAddress, deployer.address, [tokenAddress]]);
await escrow.waitForDeployment();
const escrowAddress = await escrow.getAddress();
console.log(`  HandbackEscrow         ${escrowAddress}`);

await (await records.bindEscrow(escrowAddress)).wait();
console.log("  RentalRecord bound to escrow");

await exportToApp(Number(chainId), {
  escrow: escrowAddress,
  records: recordsAddress,
  token: tokenAddress,
  deployBlock,
});
console.log("Wrote app/src/generated/{deployments.json,abis.ts}");
