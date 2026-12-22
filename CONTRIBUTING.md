# Contributing to Juggling Studio

Thanks for your interest in contributing to **Juggling Studio**! Bug reports, pattern/physics fixes, documentation improvements, and focused pull/merge requests are all welcome.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Ways to Contribute

- **Report bugs:** Open an issue with the siteswap or routine script that triggered the problem, your browser/OS, and steps to reproduce (a screenshot or short clip helps a lot).
- **Suggest features:** Open an issue describing the juggling use case you want to support before writing large amounts of code.
- **Submit code or docs:** Fix an issue, improve physics/animation edge cases, or clarify documentation.

---

## Local Development Setup

Requires **Node.js 22.12+**.

```bash
npm install
npm run dev
```

Open `http://localhost:5173/`.

### Running Verification Gates

Before submitting a change, make sure both the typechecker and the full Vitest suite pass:

```bash
npm test          # Vitest suite
npm run build     # TypeScript check + Vite production build
```

*(On Windows with PowerShell script restrictions, use `npm.cmd test` and `npm.cmd run build`, or run `node ./node_modules/typescript/bin/tsc --noEmit` and `node ./node_modules/vitest/vitest.mjs run`.)*

If your change touches the page itself (`src/main.ts`), also run the browser test. It opens the real app in your installed Chrome, saves and plays a routine, and exports a short video (CI skips the export, which is too slow without a graphics card):

```bash
npm run test:browser
```

If your change touches shared arm, body, or throw motion code, also run the optional pose regression check to verify you didn't unintentionally shift other throw styles:

```bash
npm run poses
```

If an intentional motion change shifts the baseline, update it with `npm run poses:update` and include the updated baseline in your commit.

---

## Pull / Merge Request Guidelines

- **Keep changes focused:** One logical fix or feature per request; avoid unrelated refactors.
- **Protect read-only upstream data:** Do not modify files in `data/jugglinglab/upstream/` or `data/jugglinglab/remastered/` unless explicitly working on the Juggling Lab pipeline.
- **Add tests for behavior changes:** Cover new siteswap rules, physics fixes, or routine syntax with Vitest unit tests under `tests/`.

---

## Licensing

By contributing to Juggling Studio, you agree that your contributions will be licensed under the project's license ([AGPL-3.0-or-later](LICENSE)), except for changes specifically inside the GPL-2.0 Juggling Lab adapter (`scripts/jugglinglab/`), which remain under GPL-2.0 (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
