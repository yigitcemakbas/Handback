# Handback

**Handback keeps a tenant's rental deposit in a smart contract that follows fixed rules.**

The app is live at [handback-chi.vercel.app](https://handback-chi.vercel.app) and runs on the Sepolia test network.

When you rent a home, you pay the landlord a security deposit, and the landlord keeps that money until you move out. At that point the landlord also decides how much of it you get back. Unfair deductions and deposits that are never returned cause a large share of landlord–tenant disputes. Some countries require landlords to place deposits with government-approved protection schemes for this reason, and the UK has done so since 2007. Most countries have no such protection.

Handback is a deposit protection protocol on Ethereum that does not depend on a trusted custodian. It works as follows:

- The deposit is held in an escrow contract, and neither party can spend it alone.
- The rules for returning the deposit are written into the contract, and every stage has a hard deadline. If the landlord does not file a claim in time, the tenant is refunded automatically.
- The tenant can record fingerprints of move-in photos on-chain, so neither side can swap or backdate evidence later.
- Disputes go to an arbiter whom both parties agreed on. The arbiter can divide only the disputed amount and cannot receive any of the money.
- When a lease closes, both parties receive a soulbound "rental record" NFT. Tenants build a rental history they can show to future landlords, and landlords build a public track record.

---

## How a lease works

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

The landlord starts by signing a lease offer. Signing happens off-chain, so it costs nothing, and the result is a link that the landlord sends to the tenant. The tenant opens the link, checks the terms and pays the deposit into the escrow contract in a single transaction. While the lease runs, either side can record fingerprints of photos or documents as evidence.

After the lease ends, the landlord has 14 days to file a damage claim with a written reason. Any part of the deposit that the landlord does not claim goes back to the tenant immediately. The tenant then has 7 days to accept all of the claim, part of it or none of it. The part that the tenant disputes stays locked until both sides agree on a split or the arbiter rules on it.

| Stage | Who can act | Deadline | What happens if nobody acts |
| --- | --- | --- | --- |
| The lease is running. | Either side can record evidence, and the landlord can return the deposit early. | The lease ends at `endsAt`. | Nothing happens until the lease ends. |
| The lease has ended. | The landlord can file a claim with an amount and a written reason. | The claim window closes 14 days after `endsAt`. | The tenant receives a full refund. |
| A claim has been filed. | The tenant can accept all, part or none of the claim. | The tenant has 7 days to answer. | The claim stands. |
| The claim is disputed. | The parties can settle, or the arbiter can rule on the disputed part. | The arbiter has 14 days to rule. | The disputed amount is split 50/50. |
| The lease is closed. | Both parties withdraw their shares and receive a rental record. | There is no deadline. | Nothing further can happen. |

The deadlines are constants in the protocol, so a landlord cannot write a longer claim window into an individual lease.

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

`Closed` is a terminal state. Every call that would change a closed lease reverts, and a lookup of an unknown lease ID reverts with `LeaseNotFound`. The full specification covers the actors, functions, data structures, security rules and test scenarios, and it is in [docs/SPECIFICATION.md](docs/SPECIFICATION.md).

### Why the deposit is held in a stablecoin

Deposits are paid in a stablecoin such as USDC or EURC, so a tenant who pays in 1,000 gets back 1,000 of the same currency. The escrow accepts only tokens on its allow-list. It also checks its own balance before and after each deposit and rejects tokens that charge a fee on transfer, which keeps the accounting exact. The remaining risk is that the stablecoin loses its peg, and the [Limitations](#limitations) section discusses it.

---

## What is in the repository

The `contracts/` folder is a Hardhat 3 project.

- `contracts/HandbackEscrow.sol` holds the deposits and runs the lease and dispute state machine.
- `contracts/RentalRecord.sol` is a soulbound ERC-721 token (ERC-5192) whose metadata and SVG image are generated on-chain.
- `contracts/TestStablecoin.sol` is a test ERC-20 token with 6 decimals, EIP-2612 permit support and a faucet.
- `contracts/interfaces/` contains the types that both contracts share, such as `Outcome` and `RecordData`.
- `contracts/mocks/AttackMocks.sol` contains the malicious contracts that the attack tests use.
- `test/HandbackEscrow.t.sol` contains the Solidity unit tests and the fuzz test, which use forge-std.
- `test/Attacks.t.sol` tests reentrancy, fee-on-transfer tokens, signature replay across deployments and abuse of admin powers.
- `test/LeaseLifecycle.ts` runs end-to-end tests with real EIP-712 and permit signatures through ethers v6.
- `test/Scenarios.ts` runs the specification's correct and incorrect flows, with one test for each scenario.
- `scripts/deploy.ts` deploys the contracts and writes their addresses and ABIs into the app.
- `scripts/demo-setup.ts` prepares the three demo accounts for a live demo.
- `scripts/seed-demo.ts` creates two finished leases on a local chain so the app has some history to show.

The `app/` folder is the web app, which is built with React 19, Vite, wagmi 2 and viem.

- `src/pages/` contains the dashboard and the pages for new offers, offer review, leases, the rental passport and the explanation of how the system works.
- `src/components/` contains the building blocks of those pages, such as the action panel, the evidence panel, the rule checks, the money-flow panel and the presenter bar.

The `docs/` folder contains the written material.

- `SPECIFICATION.md` describes the actors, functions, data structures, security rules, state machine and test scenarios.
- `SECURITY.md` contains the threat model and maps the project to the OWASP Smart Contract Top 10 (2026).
- `PRESENTATION.md` contains the demo script, the talking points and answers to likely questions.
- `screenshots/` shows one complete lease on Sepolia, step by step, as a backup for the live demo.

## Course topics covered

| Syllabus topic | Where the project uses it |
| --- | --- |
| Ethereum, smart contracts and MetaMask | The app works with any browser-extension wallet, including MetaMask, and all value moves through `HandbackEscrow`. |
| Hardhat and test networks | The project uses Hardhat 3 with a local node, deploy scripts and a live deployment on Sepolia. |
| The EVM, data types, functions, visibility and events | The `Lease` struct is packed into 8 storage slots, timestamps use `uint40`, and the escrow defines 11 events and 25 custom errors. |
| The `fallback` and `receive` functions | Both functions revert with `EtherNotAccepted()`, so nobody can lose ETH by sending it to the contract by mistake. |
| Decentralized applications and JavaScript | The React app reads contract state with multicall and rebuilds each lease's history from event logs. |
| Mappings, inheritance, modifiers and access control | The escrow uses the modifiers `onlyLandlord`, `onlyTenant`, `onlyArbiter`, `onlyStatus` and `leaseExists`, and it inherits from `EIP712`, `Ownable2Step`, `Pausable` and `ReentrancyGuardTransient`. |
| Gas and storage optimization | The contracts pack structs, keep evidence in event logs, use a transient-storage reentrancy guard, mark safe arithmetic as `unchecked`, and use `immutable` variables and custom errors. |
| The OWASP Smart Contract Top 10 | [docs/SECURITY.md](docs/SECURITY.md) maps each risk to the project, and dedicated attack tests cover the relevant ones. |
| NFTs and token standards | The project uses ERC-20, EIP-2612 (permit), EIP-712 (typed signatures), ERC-721, ERC-5192 (soulbound tokens), ERC-1271 (smart-contract wallets) and ERC-5267. |

## Testing and quality

- The project has 65 tests. There are 53 Solidity tests, including a fuzz test of the core invariant that runs 256 times, and 12 TypeScript end-to-end tests. Eight of the end-to-end tests are the [scenarios from the specification](docs/SPECIFICATION.md#5-test-scenarios-correct-and-incorrect-flows).
- The tests cover every line and statement of `HandbackEscrow.sol` and 99% of `RentalRecord.sol`.
- The contract asserts its core invariant whenever a lease closes: the amount paid to the tenant plus the amount paid to the landlord always equals the deposit. The fuzz test also checks that the escrow's token balance always equals what it owes.
- Every lease page in the app has a rule-check panel. It sends forbidden calls to the deployed contract as dry runs, which cost no gas, and it shows the named error that the contract returns for each one.
- The owner has no function that can move user funds. The owner can allow-list tokens and pause the creation of new leases, and the contracts cannot be upgraded.

```bash
cd contracts
npm test                 # runs all tests
npm run scenarios        # runs the specification's 8 scenarios
npm run coverage         # writes a coverage report to contracts/coverage/
npm run gas              # prints a gas table for each function
```

---

## Running it locally

You need Node 22 or later.

```bash
# 1. Install the dependencies.
cd contracts && npm install && cd ../app && npm install && cd ..

# 2. Start a local chain, and keep this terminal open.
cd contracts && npm run node

# 3. In a second terminal, deploy the contracts and create some demo history.
cd contracts && npm run deploy:local && npm run seed:local

# 4. In a third terminal, start the app at http://localhost:5173.
cd app && npm run dev
```

The app shows a presenter bar at the bottom of the screen. Its **Act as** buttons switch between the demo landlord, tenant and arbiter. On the local chain these are Hardhat's public test accounts, and the [Demo accounts](#demo-accounts) section explains how they work on Sepolia. On the local chain, the presenter bar also has time-travel buttons (+7 days, +14 days and +1 year) that move the chain clock forward, so you can show the 14-day deadlines in a few seconds.

MetaMask also works locally. Add a network with the RPC URL `http://127.0.0.1:8545` and chain ID `31337`, and then import one of Hardhat's test accounts.

> Restarting `npm run node` erases the local chain, so you need to run step 3 again afterwards.
>
> After you run `npm run demo:sepolia`, the file `app/.env.local` points the app at Sepolia. To use the local chain again, start the app with `VITE_NETWORK=local npm run dev`.

## Deploying to Sepolia

Everything in this section is free, and none of it uses real money.

### What you need

| What you need | Why you need it | Where to get it |
| --- | --- | --- |
| A deployer account | It deploys the contracts and pays the gas for the three demo accounts. | You can use any wallet that lets you export a private key, such as a [MetaMask](https://metamask.io) account. Use a new account that you only use on testnets. |
| About 0.1 Sepolia ETH on the deployer account | It pays for gas. Funding the three demo accounts takes 0.03 ETH, and the deployment needs well under the rest at normal Sepolia gas prices. | The [Google Cloud Sepolia faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) requires a Google account, and the [proof-of-work faucet](https://sepolia-faucet.pk910.de) requires no account. |
| An Etherscan API key | It lets the verify script publish the contract source code, so anyone can read the code that holds the deposits. | You can create a key for free at [etherscan.io/myapikey](https://etherscan.io/myapikey). |
| Your own RPC URL (optional) | Hardhat and the app use public Sepolia gateways by default, so you only need your own URL if you prefer one. | Set `SEPOLIA_RPC_URL` for Hardhat or `VITE_SEPOLIA_RPC_URL` for the app. |

The test token needs no faucet website. If the tenant does not have enough tUSD to pay a deposit, the offer page shows a **Get free test tUSD** button, which mints up to 10,000 tUSD per request. On the local chain, `npm run seed:local` already gives each demo account 10,000 tUSD.

### Deploy and verify

Hardhat stores your secrets in its encrypted keystore, so they never appear in a file in the repository. You choose the keystore password the first time, and you type it whenever a command needs a key.

```bash
cd contracts
npx hardhat keystore set SEPOLIA_PRIVATE_KEY   # In MetaMask: ⋮ → Account details → Show private key.
npx hardhat keystore set ETHERSCAN_API_KEY
npm run deploy:sepolia                         # This checks the balance and writes app/src/generated/deployments.json.
npm run verify:sepolia                         # This publishes the source code on Etherscan and Sourcify.
```

Commit `app/src/generated/deployments.json` and push it to `main`. Vercel then rebuilds the app from the `app` folder and publishes it at [handback-chi.vercel.app](https://handback-chi.vercel.app). Production builds read Sepolia first because `app/.env.production` sets `VITE_NETWORK=sepolia`, so the Vercel project needs no environment variables. The footer of the site links to the verified contracts on Etherscan.

If you want to use real Sepolia USDC in place of the test token, set `STABLECOIN_ADDRESS` before you deploy.

### Demo accounts

A lease needs three different addresses for the landlord, the tenant and the arbiter, but you do not need three wallets. The **Act as** buttons in the app switch between three demo accounts that sign transactions inside the browser. They are ordinary Sepolia accounts, so they use the same contract and send the same transactions as any wallet, and everything they do is visible on Etherscan. The only difference from MetaMask is that the app does not show a confirmation pop-up for each transaction.

One command prepares the demo accounts:

```bash
cd contracts
npm run demo:sepolia
```

The command does four things:

1. The first time it runs, it creates the three demo keys and saves them in `app/.env.local`, which git ignores. It also sets `VITE_NETWORK=sepolia`, so `npm run dev` in `app/` then runs on Sepolia with these accounts in any browser.
2. It tops up each account to 0.01 Sepolia ETH from the deployer. You can change the amount with `DEMO_ETH`.
3. It gives the tenant 10,000 tUSD.
4. It prepares a spare lease for the property "Flat 3B, 12 Elm Street". The tenant pays the deposit, `kitchen.jpg` is recorded as move-in evidence, and the lease ends 10 minutes later, which opens the landlord's 14-day claim window. You can change the length with `LEASE_MINUTES`, or you can skip the spare lease with `LEASE=none`.

You can run the command again safely. It only tops up what is missing, and each run prepares a fresh spare lease.

The app fills in every input of the demo for you. The offer form is complete, the claim is 400 tUSD for "Oven door cracked", the tenant accepts 100 tUSD, and the arbiter awards 200 tUSD to the tenant. The evidence panel offers two sample photos, which are stored in `app/public/demo`, and the edited copy differs from the original by a single byte. After each step, an **Act as** button shows whose turn it is. If an account runs low on gas, its balance in the presenter bar becomes a **Top up** button, which sends 0.003 ETH from the demo account with the most ETH.

The demo keys hold testnet money only, and you should never reuse them. The public Vercel build has no `.env.local` file, so each visitor's browser generates its own demo keys, and those keys start without any funds. To use a real wallet, choose it under **Connect wallet**. To hide the demo accounts completely, set `VITE_ENABLE_DEMO_ACCOUNTS=false`.

### Using it on Sepolia

- When you use the demo accounts, a new offer lasts 1 minute by default, and the **1 min** and **15 min** presets count from the moment the landlord signs. A whole lease, from the offer to the ruling, therefore fits into a live demo.
- During a lease, a large countdown shows the remaining time second by second. A panel at the top of the lease page shows where the deposit is at every moment, and its numbers count up whenever money moves to the tenant or the landlord.
- Claims, answers, settlements and rulings take effect as soon as their transactions are mined. The fallback deadlines of 14, 7 and 14 days run in real time on a public chain, so the scenario tests (`npm run scenarios`) cover them, and the time-travel buttons on the local chain can show them in seconds.

---

## Design decisions

**The offer is signed off-chain, and the deposit is paid on-chain.** The landlord signs an EIP-712 `LeaseOffer` for free. The signature, the terms and the property description travel inside the fragment of a link, so they never reach a server log. The tenant's browser verifies all of them before the tenant pays. Nonces and an expiry time prevent anyone from reusing an offer, the EIP-712 domain ties each signature to one chain and one contract, and `cancelOffer` lets the landlord revoke a link.

**Descriptions cannot be altered after signing.** The offer commits to `agreementHash = keccak256(keccak256(propertyText) ‖ keccak256(agreementPDF))`. The tenant's browser recomputes this hash, so nobody can edit the property description in the link. If the tenant drops in the agreement PDF, the browser can prove that it is the exact document that the landlord signed.

**The deposit takes one transaction.** `createLeaseWithPermit` uses EIP-2612, so the tenant approves and pays the deposit in a single transaction. The permit call sits inside a `try/catch` block, so an attacker who submits the permit first cannot block the deposit. The OWASP Smart Contract Top 10 (2026) lists this kind of front-running as an honourable mention.

**Payouts are pulled by their recipients.** The contract credits each payout to a balance, and the recipient withdraws it in a separate call. A recipient that cannot receive tokens, such as an address on the USDC blacklist, therefore cannot block the other party's money.

**Evidence is stored in event logs.** An `EvidenceRecorded` event costs a fraction of a storage write and is just as permanent. The app rebuilds each lease's history from these events.

**The party who makes a claim carries the burden of proof.** Each deadline's default outcome favours the party who did not need to act. If the landlord stays silent, the tenant is refunded. If the tenant stays silent, the claim stands. If the arbiter stays silent, the disputed amount is split evenly.

**Arbiters are accountable.** An arbiter cannot receive funds or touch the undisputed amount. The contract records each arbiter's number of rulings, average award and missed deadlines, and the app shows these statistics to the tenant before the tenant pays.

## Limitations

The following limits are known and deliberate for a course project.

- A human still has to judge damage. The protocol enforces custody, deadlines and the integrity of evidence, but it cannot decide whether a scratch counts as fair wear and tear.
- The parties have to trust the arbiter. Both parties agree on the arbiter, but a landlord could propose a friendly one, and that is why each arbiter's statistics are public and shown before signing. A pool of independent jurors, similar to Kleros, would be a natural next step.
- Reputation is pseudonymous. A tenant with a bad record can start again with a new address. Good records are valuable, so most tenants have a reason to keep theirs, and binding records to an identity attestation would close this gap.
- The deposit carries stablecoin risk. If the stablecoin loses its peg, the real value of the deposit changes with it, as happened when USDC briefly traded around $0.88 in March 2023.
- The protocol has no legal standing. Handback does not replace statutory deposit protection where it exists. It shows what such a scheme could look like without a custodian.
- The contracts have not been audited. This is a course project, and you should not use it with real money.

## Technology

The contracts use Solidity 0.8.28 (compiled via IR for the Cancun EVM), OpenZeppelin Contracts 5, Hardhat 3, forge-std and ethers v6. The app uses React 19, Vite, wagmi 2, viem and TanStack Query.
