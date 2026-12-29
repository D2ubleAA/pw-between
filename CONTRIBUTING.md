# Contributing to pw-between

Use a current Node.js 24 installation and npm for development. The library targets Node.js 20 and newer. Use the lockfile so browser and compiler versions match CI.

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium --only-shell firefox webkit
npm test
npm run test:pack
npm run format:check
```

`npm test` builds both module formats, checks TypeScript and runs the unit and browser tests with zero retries. To investigate one regression after building, use `npx playwright test tests/session.spec.ts --project=chromium --workers=1`. Run `npx playwright show-report` to inspect failures.

`npm run test:pack` packs the built files and installs the archive in an isolated temporary project. It checks the public exports, declaration files, CLI, attachments, the example spec and the expected failure and fix in the README. Type checks exercise NodeNext and bundler resolution, plus legacy Node resolution with TypeScript 5.9. Run `npm run build` first if you changed the source. It installs 0.1.0 side by side with the candidate to check interoperability in both directions and reads a ZIP produced by the real Playwright Test runner. Set `PW_VERSION` to test another supported version after installing its matching browser.

## Where to make changes

| Path                              | Responsibility                                                                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/rules.ts` and `src/types.ts` | Public rule builders, option validation and types                                                                                                         |
| `src/probe.ts`                    | Browser-side sampler. All runtime code must remain inside `install` because Playwright serializes it.                                                     |
| `src/trace.ts`                    | Stream the trace archive and correlate console markers with recorded action intervals. Keep the optional ZIP reader lazy and include the license notices. |
| `src/compare.ts`                  | Align stable observation identities, check coverage and render CI results.                                                                                |
| `src/index.ts` and `src/test.ts`  | Node lifecycle, errors, attachments and fixtures                                                                                                          |
| `src/report.ts` and `src/cli.ts`  | Report validation, presentation and command-line behavior                                                                                                 |
| `demo/`                           | Interactive example using the same sampler and report renderer                                                                                            |
| `scripts/`                        | Build, isolated installation test, demo, documentation and measurements                                                                                   |

## Checks for a change

1. Reproduce the problem with a small test. Include a passing control that would detect an overbroad fix.
2. Prefer a gated response, an event or a frame boundary over arbitrary sleeps. Never hide a flaky transition with retries.
3. Exercise all three browser engines for changes to sampling or layout. Keep the report portable and avoid collecting page content by default.
4. Update the English documentation and changelog for user-visible changes. Run `npm run format` and the checks above.
5. For demo changes, run `npm run docs:demo` and inspect the generated desktop and narrow-screen views. Review all generated files before committing. Keep private data out of screenshots and reports.

Run `npm run demo` to test the broken search, corrected search and legitimate empty response against a controlled request. Use `npm run demo:components` to generate trace and comparison artifacts from two synthetic builds. Run `npm run benchmark` for light DOM and `npm run benchmark -- --shadow` for nested shadow roots separately for timing experiments. Follow the [measurement protocol](docs/MEASUREMENTS.md) and include the raw data for any new performance claim.

For bug reports, include the package, Node.js, OS, Playwright and browser versions, a synthetic reproduction, the expected behavior and a sanitized report. Avoid uploading private traces or authentication state.
