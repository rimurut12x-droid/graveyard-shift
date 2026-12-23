# Morning Report: shift 2026-12-23

**While you were away, Graveyard Shift fixed 81 of 153 SonarQube issues across 14 repos. Every kept change passed the repo's own checks.**

- Wall clock: 8 h 0 min (2026-12-23 05:21:03 UTC to 2026-12-23 13:20:55 UTC)
- Issues: 153 planned, 90 attempted by Tirion, 81 kept, 9 reverted, 63 skipped by the triager
- Tirion runs: 105, reported cost $0.43
- Patrol: 11 SonarQube rescans after the queue drained, 2 new issues found, 15 reverted issues retried with the failure reason

## Needs you

- Fix first: tapesight PR #1 did not pass the SonarQube quality gate.
- Fix first: elfworks PR #1 did not pass the SonarQube quality gate.
- Ready to review: 12 pull requests passed the quality gate (kintsugi #1, strikeline #1, stopgap #1, yoink-gift-swap #1, headcount #1, tickmark #1, oikos #2, theseus #1, token-inbox #1, because #1, offangle #1, workings #1).
- Left for a human: 63 issues the triager did not call a safe one-file fix.

## Notes from the crew

- Triager: I said no to 63 issues. Sorry, those are yours.
- Tirion: 105 runs, reported cost $0.43. No coffee breaks.
- Verifier: 8 edits passed every test and I still threw them out. Green is not the same as right.
- The plug: pulled 1 time. We noticed. We carried on.

## Repos

| Repo | Kept | Reverted | Skipped | Bugs / Vulns / Smells on main | New in the PR | Quality gate (main → PR) | Link |
| --- | --- | --- | --- | --- | --- | --- | --- |
| tapesight | 10 of 19 | none | 9 | 13 / 4 / 1 | 1 / 0 / 0 | NONE → ERROR | [PR #1](https://github.com/rimurut12x-droid/tapesight/pull/1) |
| kintsugi | 4 of 13 | none | 9 | 0 / 4 / 9 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/kintsugi/pull/1) |
| strikeline | 6 of 10 | none | 4 | 6 / 3 / 1 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/strikeline/pull/1) |
| stopgap | 8 of 10 | none | 2 | 8 / 1 / 1 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/stopgap/pull/1) |
| yoink-gift-swap | 5 of 9 | none | 4 | 0 / 9 / 0 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/yoink-gift-swap/pull/1) |
| headcount | 5 of 9 | none | 4 | 7 / 1 / 1 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/headcount/pull/1) |
| tickmark | 3 of 7 | verifier_rejected 1 | 3 | 2 / 1 / 4 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/tickmark/pull/1) |
| oikos | 2 of 3 | none | 1 | 1 / 0 / 2 | 0 / 0 / 0 | NONE → OK | [PR #2](https://github.com/rimurut12x-droid/oikos/pull/2) |
| theseus | 1 of 11 | verifier_rejected 3, checks 1 | 6 | 1 / 2 / 8 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/theseus/pull/1) |
| token-inbox | 10 of 13 | none | 3 | 5 / 7 / 1 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/token-inbox/pull/1) |
| because | 9 of 13 | verifier_rejected 1 | 3 | 11 / 1 / 1 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/because/pull/1) |
| offangle | 4 of 9 | none | 5 | 6 / 3 / 0 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/offangle/pull/1) |
| workings | 9 of 16 | verifier_rejected 3 | 4 | 3 / 0 / 13 | 0 / 0 / 0 | NONE → OK | [PR #1](https://github.com/rimurut12x-droid/workings/pull/1) |
| elfworks | 5 of 11 | none | 6 | 3 / 6 / 1 | 0 / 0 / 1 | NONE → ERROR | [PR #1](https://github.com/rimurut12x-droid/elfworks/pull/1) |

Gate checks per repo: tapesight (test); kintsugi (test, build); strikeline (test, typecheck, build); stopgap (test); yoink-gift-swap (test); headcount (test); tickmark (test; already failing on main, not used: lint); oikos (test, typecheck, build; already failing on main, not used: lint); theseus (test, build); token-inbox (test); because (test); offangle (test); workings (test, typecheck); elfworks (test)

## Timeline (UTC)

- 2026-12-23 05:22:46 UTC: shift started
- 2026-12-23 05:41:15 UTC: oikos: pull request #2 opened for SonarQube to analyse
- 2026-12-23 05:41:47 UTC: oikos finished: 2 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:05:40 UTC: tickmark: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:06:15 UTC: tickmark finished: 3 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:13:57 UTC: pull-the-plug: shift process killed with kill -9
- 2026-12-23 06:13:57 UTC: shift process died (exit 137), restarting in 5 s
- 2026-12-23 06:14:04 UTC: process restarted, resumed with AaKcpNciWWO62sh16DB_ (105 issues already done, not redone)
- 2026-12-23 06:16:53 UTC: yoink-gift-swap: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:17:27 UTC: yoink-gift-swap finished: 5 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:18:52 UTC: headcount: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:19:24 UTC: headcount finished: 3 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:22:05 UTC: offangle: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:22:38 UTC: offangle finished: 4 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:24:32 UTC: strikeline: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:25:05 UTC: strikeline finished: 6 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:25:48 UTC: stopgap: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:26:51 UTC: stopgap finished: 7 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:33:50 UTC: theseus: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:34:22 UTC: theseus finished: 1 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:43:09 UTC: elfworks: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:43:41 UTC: elfworks finished: 3 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:44:17 UTC: kintsugi: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:45:20 UTC: kintsugi finished: 4 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:45:29 UTC: token-inbox: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:46:03 UTC: token-inbox finished: 9 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:46:53 UTC: because: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:47:57 UTC: because finished: 9 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:52:42 UTC: workings: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:53:13 UTC: workings finished: 7 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 06:53:30 UTC: tapesight: pull request #1 opened for SonarQube to analyse
- 2026-12-23 06:54:02 UTC: tapesight finished: 10 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 07:24:09 UTC: patrol round 1: SonarQube rescanned, 1 new issue queued, 15 reverted issues retried
- 2026-12-23 07:26:23 UTC: stopgap finished: 8 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 07:32:16 UTC: tickmark finished: 3 kept, branch pushed, SonarQube analysis failed
- 2026-12-23 07:38:35 UTC: headcount finished: 5 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 07:42:13 UTC: theseus finished: 1 kept, branch pushed, SonarQube analysis failed
- 2026-12-23 07:43:43 UTC: token-inbox finished: 10 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 07:44:50 UTC: elfworks finished: 4 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 07:48:03 UTC: strikeline finished: 6 kept, branch pushed, SonarQube analysis failed
- 2026-12-23 07:52:51 UTC: tapesight finished: 10 kept, branch pushed, SonarQube analysis failed
- 2026-12-23 07:54:17 UTC: workings finished: 9 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 08:24:27 UTC: patrol round 2: SonarQube rescanned, 1 new issue queued, 0 reverted issues retried
- 2026-12-23 08:26:35 UTC: elfworks finished: 5 kept, branch pushed and analysed by SonarQube Cloud
- 2026-12-23 13:20:55 UTC: shift ended

## Kept changes

- tapesight `1c5cccf`: typescript:S9383 in `app/src/companion.ts` (AaKcoz2gvdg4iIux3pgv)
- tapesight `11a7026`: typescript:S9383 in `app/src/main.ts` (AaKcoz2evdg4iIux3pgr)
- tapesight `ab31a95`: typescript:S9383 in `app/src/main.ts` (AaKcoz2evdg4iIux3pgs)
- tapesight `d038a9c`: typescript:S9383 in `app/src/main.ts` (AaKcoz2evdg4iIux3pgt)
- tapesight `d57cd3d`: javascript:S6544 in `server/lib/app.mjs` (AaKcoz1Mvdg4iIux3pgh)
- tapesight `b7ad665`: javascript:S2259 in `server/lib/app.mjs` (AaKcoz1Mvdg4iIux3pgj)
- tapesight `c414784`: javascript:S9383 in `server/lib/app.mjs` (AaKcoz1Mvdg4iIux3pgk)
- tapesight `5251ae4`: javascript:S9383 in `server/lib/market.mjs` (AaKcoz2Zvdg4iIux3pgn)
- tapesight `27b73cc`: javascript:S9383 in `server/lib/telegram.mjs` (AaKcoz2Yvdg4iIux3pgm)
- tapesight `39e18e8`: javascript:S9383 in `server/lib/volatility.mjs` (AaKcoz2cvdg4iIux3pgq)
- kintsugi `9b93695`: typescript:S8786 in `core/stack.ts` (AaKcnjc9GtWkGDwQsc4I)
- kintsugi `67ea56a`: typescript:S8786 in `core/stack.ts` (AaKcnjc9GtWkGDwQsc4K)
- kintsugi `a7fb0d2`: typescript:S8786 in `core/stack.ts` (AaKcnjc9GtWkGDwQsc4L)
- kintsugi `f6b1cbf`: typescript:S4036 in `scripts/backtest/run.ts` (AaKcnjeVGtWkGDwQsc4S)
- strikeline `fe620b4`: typescript:S9383 in `keeper/fund-burner.ts` (AaKcozeOq_skhfTISsXb)
- strikeline `14b9cc7`: typescript:S9383 in `keeper/keeper.ts` (AaKcozeQq_skhfTISsXd)
- strikeline `38083c3`: typescript:S9383 in `keeper/test-mint.ts` (AaKcozeMq_skhfTISsXZ)
- strikeline `9d9a970`: typescript:S9383 in `keeper/verify.ts` (AaKcozeNq_skhfTISsXa)
- strikeline `e9b6e47`: typescript:S6848 in `web/src/App.tsx` (AaKcozeWq_skhfTISsXf)
- strikeline `744f897`: typescript:S9383 in `web/src/main.ts` (AaKcozeXq_skhfTISsXg)
- stopgap `b6f9a77`: jssecurity:S5696 in `public/app.js` (AaKcnbZZ9TbrS5qri9uX)
- stopgap `e8c824c`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uR)
- stopgap `365d77e`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uS)
- stopgap `00db25d`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uT)
- stopgap `0001133`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uU)
- stopgap `553a6c5`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uV)
- stopgap `f405143`: javascript:S9383 in `public/app.js` (AaKcnbZZ9TbrS5qri9uW)
- stopgap `b7686ab`: javascript:S8786 in `src/env.mjs` (AaKcnbYN9TbrS5qri9uP)
- yoink-gift-swap `3ae3e78`: javascript:S5443 in `video/record.mjs` (AaKcozWfTYcgwpVuaiL1)
- yoink-gift-swap `867aad5`: jssecurity:S8707 in `video/make-music.mjs` (AaKcozWdTYcgwpVuaiL0)
- yoink-gift-swap `d4e25b0`: jssecurity:S8707 in `video/record.mjs` (AaKcozWfTYcgwpVuaiL2)
- yoink-gift-swap `2fd6a58`: javascript:S4036 in `video/make-voice.mjs` (AaKcozVMTYcgwpVuaiLy)
- yoink-gift-swap `ce080ad`: javascript:S4036 in `video/make-voice.mjs` (AaKcozVMTYcgwpVuaiLz)
- headcount `0202696`: jssecurity:S5696 in `public/app.js` (AaKcm_CgB9xKOrGNpmYH)
- headcount `33bf5d2`: javascript:S9383 in `public/app.js` (AaKcm_CgB9xKOrGNpmYD)
- headcount `c36edae`: javascript:S9383 in `public/app.js` (AaKcm_CgB9xKOrGNpmYE)
- headcount `ccd8a59`: Web:InputWithoutLabelCheck in `public/index.html` (AaKcm_CkB9xKOrGNpmYK)
- headcount `c08e536`: javascript:S8786 in `src/env.mjs` (AaKcm_BDB9xKOrGNpmYC)
- tickmark `1c9d3c6`: javascript:S9383 in `src/frontend/panel.jsx` (AaKco1OiTYcgwpVuai2Y)
- tickmark `85894b5`: javascript:S7773 in `src/core/attributes.js` (AaKco1OgTYcgwpVuai2W)
- tickmark `69a33e2`: javascript:S7773 in `src/core/attributes.js` (AaKco1OgTYcgwpVuai2X)
- oikos `70d854a`: typescript:S2871 in `src/lib/client-context.ts` (AaKcndpOdff_oJVnMdIa)
- oikos `9fc24c7`: typescript:S8786 in `src/lib/verify.ts` (AaKcndoCdff_oJVnMdIZ)
- theseus `fae334d`: typescript:S9011 in `src/components/LiveForm.tsx` (AaKcpOuRf2dBKbidFEyq)
- token-inbox `552d74b`: jssecurity:S5696 in `public/app.js` (AaKcpPCPGYiqt3Rg6h6n)
- token-inbox `bce2176`: javascript:S6418 in `src/solana.mjs` (AaKcpPCKGYiqt3Rg6h6e)
- token-inbox `9376e64`: javascript:S9383 in `public/app.js` (AaKcpPCPGYiqt3Rg6h6h)
- token-inbox `a3a60d6`: jssecurity:S7044 in `public/app.js` (AaKcpPCPGYiqt3Rg6h6k)
- token-inbox `78adb2c`: javascript:S9383 in `public/app.js` (AaKcpPCPGYiqt3Rg6h6i)
- token-inbox `87dd333`: javascript:S9383 in `public/app.js` (AaKcpPCPGYiqt3Rg6h6j)
- token-inbox `ef3bd82`: css:S4649 in `public/style.css` (AaKcpPCSGYiqt3Rg6h6o)
- token-inbox `8180b9e`: jssecurity:S7044 in `scripts/devnet-e2e.mjs` (AaKcpPCNGYiqt3Rg6h6f)
- token-inbox `d5ec9f2`: javascript:S9383 in `server.mjs` (AaKcpPCUGYiqt3Rg6h6p)
- token-inbox `6351ca4`: javascript:S8786 in `src/env.mjs` (AaKcpPA4GYiqt3Rg6h6d)
- because `9ce5b4e`: javascript:S9383 in `public/app.js` (AaKcpPGbvEvmiqrbB1TE)
- because `80b2274`: javascript:S9383 in `public/app.js` (AaKcpPGbvEvmiqrbB1TJ)
- because `629acca`: javascript:S9383 in `public/app.js` (AaKcpPGbvEvmiqrbB1TK)
- because `21414e6`: javascript:S9383 in `public/app.js` (AaKcpPGbvEvmiqrbB1TL)
- because `f7c365c`: Web:InputWithoutLabelCheck in `public/index.html` (AaKcpPGdvEvmiqrbB1TN)
- because `0832946`: javascript:S9383 in `server.mjs` (AaKcpPGgvEvmiqrbB1TO)
- because `654bbb3`: javascript:S8786 in `src/env.mjs` (AaKcpPFJvEvmiqrbB1TC)
- because `bf1edf9`: javascript:S9383 in `src/watch.mjs` (AaKcpPGZvEvmiqrbB1TD)
- because `1312231`: jssecurity:S8476 in `public/app.js` (AaKcpPGbvEvmiqrbB1TM)
- offangle `d7e4fa5`: javascript:S2259 in `src/main.js` (AaKcpOCcXO7ib6vr7mQ-)
- offangle `0c2a9a6`: javascript:S2259 in `src/main.js` (AaKcpOCcXO7ib6vr7mQ_)
- offangle `b017124`: javascript:S2259 in `src/main.js` (AaKcpOCcXO7ib6vr7mRC)
- offangle `c963a4b`: javascript:S4036 in `video/make-voice.mjs` (AaKcpOBJXO7ib6vr7mQ8)
- workings `68ae23a`: typescript:S2871 in `src/probes/ibge.ts` (AaKcpP16f2dBKbidFEzr)
- workings `4d8c201`: typescript:S2871 in `src/probes/ibge.ts` (AaKcpP16f2dBKbidFEzs)
- workings `ce1bf7c`: typescript:S8786 in `src/cli.ts` (AaKcpP1_f2dBKbidFEzw)
- workings `fd28e48`: typescript:S8786 in `src/probes/common.ts` (AaKcpP14f2dBKbidFEzp)
- workings `9551fed`: typescript:S6959 in `src/probes/nwsTemp.ts` (AaKcpP15f2dBKbidFEzq)
- workings `ab9ffdd`: typescript:S8786 in `src/probes/releases.ts` (AaKcpP12f2dBKbidFEzl)
- workings `6516500`: typescript:S8786 in `src/probes/swpc.ts` (AaKcpP0of2dBKbidFEzi)
- workings `f70a95f`: typescript:S7773 in `src/probes/releases.ts` (AaKcpP12f2dBKbidFEzm)
- workings `f367e5c`: typescript:S7773 in `src/probes/wiki.ts` (AaKcpP17f2dBKbidFEzt)
- elfworks `e5439f0`: javascript:S8786 in `netlify/server/gifts.mjs` (AaKcpNdzWWO62sh16DCE)
- elfworks `32062eb`: javascript:S9383 in `netlify/server/index.mjs` (AaKcpNd1WWO62sh16DCG)
- elfworks `b3eb59f`: Web:InputWithoutLabelCheck in `public/workshop.html` (AaKcpNd4WWO62sh16DCI)
- elfworks `f033a51`: jssecurity:S8707 in `video/make-music.mjs` (AaKcpNdwWWO62sh16DCC)
- elfworks `fde3062`: javascript:S8786 in `netlify/server/gifts.mjs` (AaKh27GG-v72q-deiRm1)

## Reverted changes and why

- tickmark: javascript:S7767 in `src/core/sampling.js`: **verifier_rejected**: The diff removes `a |= 0;` and changes `a = (a + 0x6d2b79f5) | 0` to `a += 0x6d2b79f5;`, which modifies the algorithm's behavior (the truncation to 32-bit integer is necessary for the PRNG to work correctly across all engines). This is not merely using `Math.trunc` as the rule suggests; it deletes t
- theseus: typescript:S8786 in `core/changelog.ts`: **verifier_rejected**: The change merely makes quantifiers lazy (adding '?') but does not eliminate the super-linear backtracking issue. Lazy quantifiers still allow extensive backtracking in many cases (e.g., unmatched brackets). The SonarQube rule S8786 requires simplification to reduce runtime, but this diff does not s
- theseus: typescript:S8786 in `core/changelog.ts`: **verifier_rejected**: The change replaces a literal space in the regex /^(#{1,6})\s+(.*)$/ with a character class [\t ]+, but the issue is about super-linear performance due to backtracking. The original \s+ already matches any whitespace and is not a problematic pattern for backtracking. This change does not address the
- theseus: typescript:S8786 in `core/failures.ts`: **checks**: test:     [90m 13|[39m   it("returns [] for clean output", () => expect(failingTests("all goo… |  | [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m |  | 
- theseus: typescript:S8786 in `core/failures.ts`: **verifier_rejected**: The new regex adds a negative lookahead (?:(?!\s+\d+m?s).)*? that alters behavior: it now captures only text that does not contain the trailing time pattern, whereas the original captured up to the time pattern greedily. This changes the captured group content for lines where the test name itself co
- because: javascript:S9383 in `public/app.js`: **verifier_rejected**: The diff adds async/await to the onclick handler, which changes the execution order: window.scrollTo now waits for openNote to complete, whereas originally it executed immediately. This is a behavior change beyond merely handling the promise. The rule can be satisfied without altering the sequence (
- workings: typescript:S8786 in `src/probes/releases.ts`: **verifier_rejected**: The change restricts the digit count in the version number from unlimited (\d+) to 1-3 digits, altering the set of matched strings. This is a behavior change, which is not allowed per the requirement that the diff does nothing else besides resolving the issue.
- workings: typescript:S8786 in `src/probes/swpc.ts`: **verifier_rejected**: The new regex changes the matching behavior: it no longer matches lines where numbers follow a parenthetical note (e.g., '1.2 3.4 5.6 (note) 7.8'). The original regex allowed parentheses interspersed with numbers; the new regex restricts parentheses to appear only after all numbers, which may exclud
- workings: typescript:S7773 in `src/probes/wiki.ts`: **verifier_rejected**: The diff replaces `Number.NaN` with `NaN`, which is the opposite of what the SonarQube issue (rule typescript:S7773) requests. The rule prefers `Number.NaN` over `NaN`, so the correct fix should change `NaN` to `Number.NaN`, not the other way around.

Every number above comes from the shift's run log and from SonarQube Cloud analyses of main and of each repo's shift pull request.
