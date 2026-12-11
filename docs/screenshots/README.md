# Screenshots: one lease, start to finish, on Sepolia

These screenshots are from one real lease (No. 10) on the Sepolia deployment, captured on 11 Dec 2026. They are the backup if the live demo can't run (no wifi, Sepolia down). They follow the same steps as the demo script in [PRESENTATION.md](../PRESENTATION.md).

| # | Screenshot | What it proves |
| --- | --- | --- |
| 1 | [Landlord writes the offer](01-landlord-new-offer.png) | Terms are set by the landlord: tenant, arbiter, deposit, end date |
| 2 | [Offer signed](02-offer-signed.png) | Signing is off-chain (EIP-712): no gas, the link is the whole offer |
| 3 | [Tenant reviews the offer](03-tenant-reviews-offer.png) | The tenant's browser checks the signature and terms before paying |
| 4 | [Deposit locked in escrow](04-deposit-locked-in-escrow.png) | 1,200 tUSD sits in the contract, not with the landlord; the lease counts down |
| 5 | [Rule checks](05-rule-checks.png) | Forbidden calls against the deployed contract are all refused, each with a named error |
| 6 | [Lease over](06-lease-over.png) | The lease has ended; the landlord's 14-day claim window is open |
| 7 | [Claim filed](07-claim-filed-800-back-to-tenant.png) | The landlord claims 400; the unclaimed 800 goes back to the tenant at once |
| 8 | [Evidence check](08-evidence-check.png) | The original photo is on record; an edited copy (one byte changed) is not |
| 9 | [Partial accept](09-tenant-accepts-100-disputes-300.png) | The tenant accepts 100; only the disputed 300 stays locked |
| 10 | [Arbiter's ruling](10-arbiter-ruling-escrow-empty.png) | The arbiter splits only the 300; the escrow is now empty |
| 11 | [Tenant collects](11-tenant-collects-deposit.png) | 1,000 tUSD arrives in the tenant's own wallet |
| 12 | [History](12-history-on-chain.png) | Every step is a permanent on-chain event, each with an Etherscan link |
| 13 | [Rental record](13-tenant-passport-nft.png) | The tenant's soulbound NFT rental record, generated on-chain |
| 14 | [State machine](14-state-machine.png) | The lease lifecycle and its deadlines |
| 15 | [Test results](15-test-scenarios-pass.png) | All 65 tests pass, including the 8 spec scenarios |
