/**
 * Publishes the source code of the deployed contracts on Etherscan and Sourcify, so anyone can
 * read and check what is running. Reads the addresses written by scripts/deploy.ts.
 *
 *   npm run verify:sepolia
 */
import { network } from "hardhat";
import hre from "hardhat";
import { verifyContract } from "@nomicfoundation/hardhat-verify/verify";
import { readDeployments } from "./lib/export.js";

const { ethers, networkName } = await network.getOrCreate();
const { chainId } = await ethers.provider.getNetwork();
const d = (await readDeployments())[String(chainId)];
if (!d) {
  console.error(`No deployment for chain ${chainId} in app/src/generated/deployments.json. Deploy first.`);
  process.exit(1);
}

const contracts = [
  ...(d.testToken ? [{ name: "TestStablecoin", address: d.token, constructorArgs: [] as unknown[] }] : []),
  { name: "RentalRecord", address: d.records, constructorArgs: [] as unknown[] },
  { name: "HandbackEscrow", address: d.escrow, constructorArgs: [d.records, d.owner, [d.token]] },
];

let failures = 0;
for (const provider of ["etherscan", "sourcify"] as const) {
  for (const c of contracts) {
    try {
      await verifyContract(
        { address: c.address, constructorArgs: c.constructorArgs, contract: `contracts/${c.name}.sol:${c.name}`, provider },
        hre,
      );
      console.log(`✔ ${c.name} verified on ${provider}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/already (been )?verified/i.test(message)) {
        console.log(`✔ ${c.name} already verified on ${provider}`);
      } else {
        failures++;
        console.warn(`✘ ${c.name} on ${provider}: ${message.split("\n")[0]}`);
      }
    }
  }
}
console.log(`\nDone on ${networkName}${failures ? ` with ${failures} failure(s)` : ""}.`);
if (chainId === 11155111n) console.log(`Escrow: https://sepolia.etherscan.io/address/${d.escrow}#code`);
