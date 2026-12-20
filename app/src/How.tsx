// The rules, short: goal, clues, money, trust.
import { DRINKS, Drink } from "./drinks";
import { chain, net } from "./env";
import { EnclaveBadge, Feedback, Legend, Peg, Thermo, heat } from "./ui";

const row = (seq: number[], size = 26) => (
  <span className="code inl">
    {seq.map((n, i) => (
      <Peg key={i} n={n} size={size} />
    ))}
  </span>
);

const ex = (guess: number[], black: number, white: number) => (
  <div className="example">
    {row(guess, 38)}
    <Feedback black={black} white={white} text len={4} />
  </div>
);

const SCALE: [number, number][] = [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1]];

export function HowToPlay() {
  return (
    <article className="how">
      <a href="#/" className="back">← Back</a>
      <h1>How to play <em>Crackpot</em></h1>
      <p className="lede">A hidden row of drinks. Guess it before anyone else and the whole pot is yours.</p>

      <section>
        <h2>1. The goal</h2>
        <p>Every game hides a secret row of 4 drinks, like {row([3, 0, 5, 2])}. Every drink in the row is different. Match the exact drinks in the exact order.</p>
        <div className="gallery">
          {DRINKS.map((d, i) => (
            <figure key={d.name}>
              <Drink n={i} size={58} />
              <figcaption>{d.name}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section>
        <h2>2. Reading the clues</h2>
        <p>After each guess you get a reaction, from freezing to burning, plus dots that tell you why:</p>
        <div className="scale">
          {SCALE.map(([b, w]) => {
            const h = heat(b, w, 4);
            return (
              <div key={h.cls} className={`scale-step ${h.cls}`}>
                <span className="face">{h.face}</span>
                <b>{h.label}</b>
                <Thermo level={h.level} />
              </div>
            );
          })}
        </div>
        <Legend />
        <p className="muted">If the secret is {row([1, 2, 3, 4])} (you can never see it, this is only an example):</p>
        {ex([1, 3, 2, 5], 1, 2)}
        <p className="muted">The beer bottle is in the right spot. The coffee cup and blue can are in the code but in the wrong spots. The juice is not in the code.</p>
        {ex([4, 3, 2, 1], 0, 4)}
        <p className="muted">All four drinks are right, every one in the wrong spot. Just rearrange them.</p>
        <p><b>Tip:</b> clues say how many, never which. Open with guesses that test different drinks, then use the dots to place them.</p>
      </section>

      <section>
        <h2>3. Money, in plain words</h2>
        <div className="table">
          <div><b>You join</b><span>Buy a pack of guesses. Each guess costs a bit more than your last, and whatever you do not spend is refunded.</span></div>
          <div><b>Someone cracks it</b><span>The cracker wins the prize plus every guess fee, minus a small host cut.</span></div>
          <div><b>Time runs out</b><span>The player with the most drinks in the right spot gets a share of the fees. The host keeps the rest.</span></div>
          <div><b>It never starts</b><span>Every game opens in a lobby and the clock only runs once the host presses Start, so friends can join first. If the host calls it off, or never starts it within an hour, everyone's credit and the host's prize are refunded. Nobody pays for guesses before the start.</span></div>
        </div>
      </section>

      <section>
        <h2>4. Why you can trust it</h2>
        <ul>
          <li><b>Nobody can peek.</b> The code is picked by verifiable randomness inside a secure enclave. The host, the other players and this site never see it.</li>
          <li><b>Clues cannot be faked.</b> They are scored by the program inside the enclave, and your clues are private to you.</li>
          <li><b>Check it yourself.</b> Guesses run privately in the rollup, but the opening, the payout and the revealed code land on Solana. Every finished game has links to the {net === "devnet" ? "Solana Explorer" : "transactions"} so you can verify the payout.</li>
        </ul>
        <p><EnclaveBadge /></p>
        {chain.net.tee && <p className="muted">This is {net}, so the coins are test coins. Same rules as the real thing.</p>}
      </section>

      <p className="cta"><a className="btn play" href="#/practice">Try it free</a><a className="btn alt" href="#/">Find a game</a></p>
    </article>
  );
}
