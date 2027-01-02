# The Hindi written for this app

Formal (Sanskrit-based) Hindi for the meanings that no dictionary we may use had it for.
**All of it was written by an AI.** The card marks it `AI`, unless a dictionary turned
out to have the same word. Some of it will be wrong: put it right here.

`tools/build-hindi.mjs` reads every `.txt` file in this folder, lays the lines over what
the dictionaries have, and writes `dictionary/hi-3/`.

## To put a word right

1. Find its line. Single words are in the file of their first letter; the others are
   listed below.
2. Change the Hindi.
3. Rebuild, and check:

       node tools/build-hindi.mjs --langle=DIR --freedict=DIR
       node tools/dictionary-check.mjs

   The top of `tools/build-hindi.mjs` says where the two downloads come from. Before a
   release, raise `EDITION` there, in `src/dictionary/hindi.js` and in `sw.js`, or
   devices that already have the dictionary will keep the old one.

A word that has to stay right can be added to `tools/hindi-known-words.txt`, which the
check reads.

## A line

    ankle 1: गुल्फ | टखना

The word; the number of its meaning, counted as in `dictionary/en-2/`, which is the
order on the card; the formal words, best first; and after `|` the everyday ones, which
may be left out. Where a dictionary has everyday words of its own, those are shown
instead. Hindi letters only. The build stops at a line it cannot read and names it.

## The files

| File | What is in it |
|---|---|
| `a.txt` … `z.txt` | Single words: their first three meanings, and every meaning of the 5,000 commonest |
| `phrases.txt` | Common phrases and phrasal verbs: *give up*, *look after* |
| `by-rule.txt` | Words that follow from another by rule: *-ly* (रूप से), *-ness* (ता), "relating to" (-संबंधी) |
| `kinds.txt` | Not translations. For rare species, medicines, peoples and units Hindi has no word of its own, and this says what kind of thing it is: *aardwolf* स्तनपायी-विशेष. `tools/dictionary-check.mjs` does not count them as translated |
| `small-words.txt` | *of*, *because*, *without*: they have no numbered meaning, so their number is 0 |

## What to write

- A word built from Sanskrit and used in Hindi, not one that is only Sanskrit.
- No Persian, Arabic or English word, except a name or where Hindi has nothing else
  (*चाय*). Those belong after the `|`.
- Verbs end in करना or होना.
- Nothing obscene. An insult is described as one: *… के प्रति अपशब्द*.
