/** Plain-language explainer: the two questions everyone asks first. */
export function How() {
  return (
    <article className="prose">
      <h1>How disputes work</h1>
      <p className="lede-sm">An example: the deposit is 1,000 and the landlord says the oven was broken.</p>

      <ol className="walkthrough">
        <li>
          <h3>The landlord must act first, on a deadline</h3>
          <p>
            They have 14 days after the lease ends to file a claim, say 300 for the oven, with a written reason. If they file nothing, anyone can trigger a
            full refund. The burden is on the person who wants to keep the money.
          </p>
        </li>
        <li>
          <h3>Undisputed money moves immediately</h3>
          <p>
            The moment the claim is filed, the unclaimed 700 is released to the tenant. Only the 300 in question stays locked. The tenant then has 7 days to
            accept it, accept part of it ("I'll pay 100"), or dispute it.
          </p>
        </li>
        <li>
          <h3>The two sides can settle at any time</h3>
          <p>Either side proposes a split. When both name the same number, it pays out instantly. Conceding everything needs no agreement at all.</p>
        </li>
        <li>
          <h3>Otherwise the arbiter decides, within limits</h3>
          <p>
            Both parties agreed on the arbiter when they signed, for example a letting agency or a mediator. The arbiter reviews the evidence and splits{" "}
            <em>only the disputed 300</em>. They can never take any of it, and they can't touch the other 700. Their rulings and missed deadlines are public, so
            future tenants can judge them.
          </p>
        </li>
        <li>
          <h3>No money is ever stuck</h3>
          <p>If the arbiter goes silent for 14 days, the disputed amount is split 50/50. Every stage has a deadline and a default outcome.</p>
        </li>
      </ol>

      <h2>What about evidence?</h2>
      <p>
        At move-in, both sides photograph the flat and anchor the photos' fingerprints (keccak-256 hashes) on-chain. The photos themselves stay private on
        their devices. At move-out, anyone can drop a photo into the app and prove it is the exact, unedited image taken on move-in day, with a timestamp
        nobody can backdate.
      </p>

      <h2>Doesn't crypto change in value?</h2>
      <p>
        Deposits are held in a <strong>stablecoin</strong>, a token pegged 1:1 to a normal currency (for example USDC to the US dollar or EURC to the euro), not
        in ETH. 1,000 in means 1,000 out. The escrow only accepts tokens on an allow-list, which also keeps out tokens that take fees or change balances on
        their own. The remaining risk is the stablecoin losing its peg, as USDC briefly did in March 2023. That's a real but rare risk, and it's listed in our
        limitations.
      </p>

      <h2>What the blockchain does, and doesn't, fix</h2>
      <p>
        A smart contract can't see a broken oven, so a human still judges damage. What the blockchain removes is the reason deposits get withheld unfairly:{" "}
        <strong>the landlord no longer holds the money</strong>, <strong>deadlines enforce themselves</strong>, and{" "}
        <strong>evidence can't be altered after the fact</strong>.
      </p>
      <p>
        <a className="btn btn-primary" href="#/">
          Back to the app
        </a>
      </p>
    </article>
  );
}
