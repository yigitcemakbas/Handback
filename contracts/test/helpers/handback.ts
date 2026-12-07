/**
 * Shared setup for the TypeScript tests: one in-process Hardhat network, a deploy fixture,
 * and helpers that sign offers and permits exactly the way the web app does.
 */
import { network } from "hardhat";
import type { Signer } from "ethers";

export const { ethers, networkHelpers } = await network.create();
export const { time } = networkHelpers;

export const DAY = 24n * 60n * 60n;
export const usd = (n: number) => ethers.parseUnits(String(n), 6);

/** Mirrors `HandbackEscrow.Status`. */
export const Status = { None: 0n, Active: 1n, Claimed: 2n, Disputed: 3n, Closed: 4n } as const;

/** Mirrors `IRentalRecord.Outcome`. */
export const Outcome = {
  None: 0n,
  ReleasedByLandlord: 1n,
  NoClaimFiled: 2n,
  ClaimAccepted: 3n,
  ClaimUncontested: 4n,
  Settled: 5n,
  Arbitrated: 6n,
  ArbiterTimeout: 7n,
} as const;

export const LEASE_OFFER_TYPES = {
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

export async function deployFixture() {
  const [owner, landlord, tenant, arbiter, stranger] = await ethers.getSigners();
  const token = await ethers.deployContract("TestStablecoin");
  const records = await ethers.deployContract("RentalRecord");
  const escrow = await ethers.deployContract("HandbackEscrow", [
    await records.getAddress(),
    owner.address,
    [await token.getAddress()],
  ]);
  await records.bindEscrow(await escrow.getAddress());
  await token.connect(tenant).faucet(usd(5_000));
  return { owner, landlord, tenant, arbiter, stranger, token, records, escrow };
}

export type Fixture = Awaited<ReturnType<typeof deployFixture>>;

/** The landlord signs a lease offer off-chain (EIP-712). No transaction, no gas. */
export async function signOffer(f: Fixture, overrides: Partial<Record<string, unknown>> = {}) {
  const now = BigInt(await time.latest());
  const offer = {
    landlord: f.landlord.address,
    tenant: f.tenant.address,
    arbiter: f.arbiter.address,
    token: await f.token.getAddress(),
    deposit: usd(1_200),
    endsAt: now + 180n * DAY,
    agreementHash: ethers.keccak256(ethers.toUtf8Bytes("Flat 3B, 12 Elm Street — rental agreement v2")),
    nonce: BigInt(Math.floor(Math.random() * 1e12)),
    offerExpiry: now + 7n * DAY,
    ...overrides,
  };
  const domain = {
    name: "Handback",
    version: "1",
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await f.escrow.getAddress(),
  };
  const signature = await f.landlord.signTypedData(domain, LEASE_OFFER_TYPES, offer);
  return { offer, signature };
}

/** The tenant signs an EIP-2612 permit so approval and deposit happen in one transaction. */
export async function signPermit(f: Fixture, owner: Signer, value: bigint, deadline: bigint) {
  const ownerAddress = await owner.getAddress();
  const domain = {
    name: "Test USD",
    version: "1",
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await f.token.getAddress(),
  };
  const types = {
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };
  const message = {
    owner: ownerAddress,
    spender: await f.escrow.getAddress(),
    value,
    nonce: await f.token.nonces(ownerAddress),
    deadline,
  };
  return ethers.Signature.from(await owner.signTypedData(domain, types, message));
}

/** Signs an offer and has the tenant pay the deposit (approve + createLease). Returns the lease ID. */
export async function openLease(f: Fixture, overrides: Partial<Record<string, unknown>> = {}) {
  const { offer, signature } = await signOffer(f, overrides);
  await f.token.connect(f.tenant).approve(await f.escrow.getAddress(), offer.deposit);
  await f.escrow.connect(f.tenant).createLease(offer, signature);
  return { leaseId: await f.escrow.leaseCount(), offer, signature };
}
