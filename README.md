# Handback

**Rental deposits held by a smart contract, not by the landlord.**

When you rent a home you hand the landlord a security deposit, and from then on they hold all the leverage. Unfair deductions and deposits that never come back are a constant source of landlord–tenant disputes. Some countries (the UK since 2007, for example) force landlords to lodge deposits with government-approved protection schemes for exactly this reason. Most countries have nothing comparable.

Handback is a trust-minimised deposit protection protocol on Ethereum:

- The deposit sits in an **escrow contract that neither party can spend unilaterally**.
- The rules for getting it back are **fixed in code, with hard deadlines**. If the landlord stays silent, the tenant is refunded automatically.
- Move-in photos are **fingerprinted on-chain**, so neither side can swap or backdate evidence later.
- Disputes go to an **arbiter who can only split the disputed amount** and can never receive any of it.
- Every closed lease mints a **soulbound "rental record" NFT** to both parties: a portable, verifiable rental history for tenants and a public track record for landlords.

---

## How it works

```mermaid
sequenceDiagram
    autonumber
    actor L as Landlord
    actor T as Tenant
    participant E as HandbackEscrow
    actor A as Arbiter
    L-->>T: Signed offer link (EIP-712, off-chain, free)
    T->>E: createLeaseWithPermit(offer, sig, permit), one tx
    Note over E: Deposit locked. Status: Active
    T->>E: recordEvidence(move-in photo hashes)
    Note over E: ...lease runs...
    alt landlord files nothing within 14 days
        T->>E: finalize() → full refund
    else landlord claims X with a reason
        L->>E: fileClaim(X, reason): deposit − X released to tenant now
        T->>E: respondToClaim(accepted): accepted part → landlord
        alt both sides agree
            L->>E: proposeSettlement(n)
            T->>E: proposeSettlement(n) → executes
        else arbiter decides within 14 days
            A->>E: resolveDispute(toTenant)
        else arbiter silent
            T->>E: finalize() → 50/50 split
        end
    end
    E-->>T: RentalRecord (soulbound ERC-721)
    E-->>L: RentalRecord (soulbound ERC-721)
```

| Stage | Who acts | Deadline | If nobody acts |
| --- | --- | --- | --- |
| Lease running | Either side may anchor evidence; landlord may return the deposit early | `endsAt` | — |
| Move-out | Landlord files a claim (amount + written reason) | `endsAt + 14 days` | **Full refund to tenant** |
| Claim filed | Tenant accepts all / part / none | `+ 7 days` | Claim stands |
| Dispute | Parties settle, or arbiter rules on the disputed part only | `+ 14 days` | **50/50 split** |
| Closed | Both withdraw their share; both receive a rental record | — | — |

The deadlines are protocol constants, not negotiable terms, so the stronger party can't write a one-year claim window into the lease.

### Lease state machine

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Active: tenant accepts signed offer
    Active --> Claimed: landlord files claim
    Claimed --> Disputed: tenant disputes some or all
    Active --> Closed: released, or no claim in 14 days
    Claimed --> Closed: accepted, no answer in 7 days, or claim withdrawn
    Disputed --> Closed: settled, ruled, or 50/50 after 14 days
    Closed --> [*]
```

`Closed` is terminal: every state-changing call on a closed lease reverts, and an unknown lease ID reverts with `LeaseNotFound`. The full specification (actors, functions, data structures, security rules and test scenarios) is in **[docs/SPECIFICATION.md](docs/SPECIFICATION.md)**.

### Why not just use ETH?
Deposits are denominated in a **stablecoin** (e.g. USDC or EURC), so 1,000 in means 1,000 out. The escrow only accepts allow-listed tokens and **rejects fee-on-transfer tokens at deposit time** (a balance-delta check), which keeps the books exact. The residual risk is a stablecoin de-peg, covered under [Limitations](#limitations).

---

## What's in the repo

```
contracts/                 Hardhat 3 project
  contracts/
    HandbackEscrow.sol      The escrow and dispute state machine
    RentalRecord.sol       Soulbound ERC-721 (ERC-5192), fully on-chain SVG metadata
    TestStablecoin.sol     6-decimal ERC-20 + EIP-2612 permit, with a test faucet
    interfaces/            Shared types (Outcome, RecordData)
    mocks/AttackMocks.sol  Malicious contracts used by the attack tests
  test/
    HandbackEscrow.t.sol    Solidity unit + fuzz tests (forge-std)
    Attacks.t.sol          Reentrancy, fee-on-transfer, cross-deployment replay, admin abuse
    LeaseLifecycle.ts      End-to-end tests with real EIP-712 / permit signatures (ethers v6)
    Scenarios.ts           The spec's correct and incorrect flows, one test each (npm run scenarios)
    helpers/handback.ts    Shared fixture and signing helpers
  scripts/
    deploy.ts              Deploys and writes addresses + ABIs into the app
    seed-demo.ts           Local demo history (two finished leases)
app/                       React 19 + Vite + wagmi 2 + viem
  src/pages/               Home/dashboard, New offer, Review offer, Lease, Passport, How it works
  src/components/          DepositBar, ActionPanel, EvidencePanel, RuleChecks, StateMachine, Timeline, PresenterBar…
docs/
  SPECIFICATION.md         Actors, functions, data structures, rules, state machine, test scenarios
  SECURITY.md              Threat model, OWASP Smart Contract Top 10 (2026) mapping
  PRESENTATION.md          Demo script, talking points, likely questions
```

## Course topics covered

| Syllabus topic | Where |
| --- | --- |
| Ethereum, smart contracts, MetaMask | Browser-wallet connector; all value flows through `HandbackEscrow` |
| Hardhat, test networks | Hardhat 3 (EDR), local node, Sepolia config, deploy scripts |
| EVM, data types, functions, visibility, events | Packed `Lease` struct (8 slots), `uint40` timestamps, custom errors, 11 events |
| `fallback` / `receive` | Both revert with `EtherNotAccepted()` so nobody loses ETH sent by mistake |
| DApp front end, JavaScript | React app reading state with multicall and rebuilding history from event logs |
| Mappings, inheritance, modifiers, access control | `onlyLandlord` / `onlyTenant` / `onlyArbiter` / `onlyStatus` / `leaseExists`; inherits `EIP712`, `Ownable2Step`, `Pausable`, `ReentrancyGuardTransient` |
| Gas and storage optimisation | Struct packing, evidence kept in event logs instead of storage, transient-storage reentrancy guard, `unchecked` where provably safe, `immutable`, custom errors |
| OWASP Smart Contract Top 10 | [docs/SECURITY.md](docs/SECURITY.md), with dedicated attack tests |
| NFTs and token standards | ERC-20, EIP-2612 (permit), EIP-712 (typed signatures), ERC-721, ERC-5192 (soulbound), ERC-1271 (smart-wallet landlords via `SignatureChecker`), ERC-5267 |

## Quality bar

- **65 tests**: 53 Solidity (including a 256-run fuzz test of the core invariant) + 12 TypeScript end-to-end, 8 of which are the [specification's scenarios](docs/SPECIFICATION.md#5-test-scenarios-correct-and-incorrect-flows).
- **Live rule checks** in the app: every lease page can fire forbidden calls at the deployed contract as dry runs and show the named error each one is refused with.
- **100% line and statement coverage** on `HandbackEscrow.sol`, 99% on `RentalRecord.sol`.
- **Core invariant**, checked on every close with `assert` and fuzzed: `paidToTenant + paidToLandlord == deposit`, and the escrow's token balance always equals what it owes.
- **No admin path to user funds.** The owner can only allow-list tokens and pause *new* leases. Not upgradeable.

```bash
cd contracts
npm test                 # all tests
npm run scenarios        # just the specification's 8 scenarios
npm run coverage         # coverage report (HTML in contracts/coverage/)
npm run gas              # per-function gas table
```

---

## Running it locally

Requirements: Node 22+.

```bash
# 1. install
cd contracts && npm install && cd ../app && npm install && cd ..

# 2. start a local chain (keep this terminal open)
cd contracts && npm run node

# 3. in a second terminal: deploy + create demo history
cd contracts && npm run deploy:local && npm run seed:local

# 4. in a third terminal: start the app
cd app && npm run dev       # http://localhost:5173
```

The app has a **presenter bar** (bottom of the screen, local chain only):
- **Act as** switches instantly between the demo landlord, tenant and arbiter (Hardhat's public test accounts, signed by the local node).
- **Time travel** (+1 day / +7 days / +14 days / +1 year) fast-forwards the chain clock, so 14-day deadlines can be shown live.

MetaMask works too: add network `http://127.0.0.1:8545`, chain id `31337`, and import a Hardhat test account.

> Restarting `npm run node` wipes the chain. Run step 3 again afterwards.

## Deploying to Sepolia

```bash
cd contracts
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY      # a throwaway deployer key with Sepolia ETH
npm run deploy:sepolia                            # writes app/src/generated/deployments.json
```

To use real Sepolia USDC instead of the test token, set `STABLECOIN_ADDRESS` before deploying. Then build the app with `VITE_ENABLE_DEMO_ACCOUNTS=false` and host `app/dist` on any static host (GitHub Pages, Vercel, IPFS). It needs no backend.

---

## Design decisions

**Off-chain offer, on-chain funding.** The landlord signs an EIP-712 `LeaseOffer` for free; the signature, terms and property description travel in a link (inside the URL fragment, so they never reach a server log). The tenant's browser verifies everything before paying. Nonces and expiry prevent replay, the EIP-712 domain binds the signature to one chain and one contract, and `cancelOffer` revokes a link.

**Tamper-evident descriptions.** `agreementHash = keccak256(keccak256(propertyText) ‖ keccak256(agreementPDF))`. The tenant's browser recomputes it, so the property description in the link can't be edited, and dropping the PDF proves it's the exact document that was signed.

**One-transaction deposit.** `createLeaseWithPermit` uses EIP-2612, so approving and depositing happen in a single transaction. The permit call is wrapped in `try/catch`, so a front-runner who submits the permit first can't block the deposit (an OWASP 2026 "honourable mention").

**Pull payments.** Payouts are credited and then withdrawn. A recipient that can't receive tokens (for example a USDC-blacklisted address) can never block the other party's money.

**Evidence in logs, not storage.** `EvidenceRecorded` events cost a fraction of storage writes and are just as permanent. The app rebuilds the full lease history from events.

**Burden of proof on the claimant.** The default outcome of every deadline favours the party who didn't have to act: silence from the landlord means a refund, silence from the tenant means the claim stands, silence from the arbiter means an even split.

**Arbiter accountability.** The arbiter can't receive funds and can't touch the undisputed amount. Their number of rulings, average award and missed deadlines are stored on-chain and shown to tenants *before* they sign.

## Limitations

These are known and deliberate scope limits.

- **A human still judges damage.** The protocol enforces custody, deadlines and evidence integrity; it doesn't decide whether a scratch is "fair wear and tear".
- **Arbiter trust.** Both parties pick the arbiter. A landlord could propose a friendly one, which is why arbiter statistics are public and shown before signing. A juror pool (Kleros-style) is a natural next step.
- **Pseudonymous reputation.** A tenant with a bad record can start over with a new address. Good records are valuable, so the incentive is to keep one; binding to an identity attestation would close the gap.
- **Stablecoin risk.** If the stablecoin de-pegs (USDC briefly traded around $0.88 in March 2023), the deposit's real value moves with it.
- **Legal recognition.** Handback doesn't replace statutory deposit protection where it exists; it shows what such a scheme looks like without a custodian.
- **Unaudited.** This is a course project, so don't use it with real money.

## Tech

Solidity 0.8.28 (via-IR, Cancun) · OpenZeppelin Contracts 5 · Hardhat 3 + forge-std · ethers v6 · React 19 · Vite · wagmi 2 · viem · TanStack Query
