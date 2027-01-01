# Contributing

Two rules are not negotiable.

1. No local models and no local inference. Timing comes from published data and
   public APIs only. Do not add a model runtime, do not download weights, do not
   run anything on the user's machine to guess at timings.
2. The canonical Qur'an text is never edited to match a timing file. If a timing
   file disagrees with the text, the timing file is wrong.

## Branches

Never commit straight to `main`. Every change goes on its own branch, named for
what it does:

- `fix/<topic>` for a bug
- `feat/<topic>` for new behaviour
- `docs/<topic>` for documentation

One concern per branch, and small enough that the whole diff can be read in one
sitting. If a change needs two unrelated things, that is two branches.

## Merging

Merge only when the full set is green on that branch: unit tests, typecheck,
build, golden shots, the style gate, audio verification, plus whatever the change
touches. Then fast-forward `main` to the branch, delete the branch, and report
the commit that landed.

If a branch is abandoned, delete it and say why in one line.

## Claims

Every claim in a commit message, a report or a doc needs the command that proves
it and the number it produced. A passing suite is not proof on its own: say what
was run, on which tree, and what came back.
