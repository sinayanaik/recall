# The Hindi written for this app

Hindi for the meanings that no dictionary we may use had it for, or had it right for.
**All of it was written by an AI.** The card marks it `AI`, unless a dictionary turned
out to have the same word. Some of it will be wrong: put it right here.

`tools/build-hindi.mjs` reads every `.txt` file in this folder, lays the lines over what
the dictionaries have, and writes the Hindi dictionary.

## Two rounds

The first round, now in `first-round/`, aimed at a formal word for every meaning, and so
made words up: *address* was निवास-संकेत. Nothing of it is shown any more unless real Hindi
text, a spelling list or a dictionary made by people has the word (`tools/hindi-in-use.mjs`).
It is being written again, one letter to a file in this folder, and `first-round/` goes
when that is done. **Put nothing new in it.**

## To put a word right

1. Find its line, in the file of its first letter, or `phrases.txt`. If it is only in
   `first-round/`, write a new one here instead: it is read later and wins.
2. Rebuild, and check:

       node tools/build-hindi.mjs --langle=DIR --freedict=DIR
       node tools/dictionary-check.mjs

   The top of `tools/build-hindi.mjs` says where the two downloads come from. Before a
   release, raise `EDITION` there, in `src/dictionary/hindi.js` and in `sw.js`, or
   devices that already have the dictionary will keep the old one.

A word that has to stay right can be added to `tools/hindi-known-words.txt`, which the
check reads.

## A line

    curse 1: अपशब्द कहना | गाली देना @ shouted, angrily, swearing

The word; the number of its meaning, counted as in `dictionary/en-2/`, which is the order
on the card; the formal words, best first; after `|` the everyday ones; and after `@` a few
English words that are likely to stand near it when it means this. One line serves every
word WordNet gives the same meaning to.

| | |
|---|---|
| `bank 2: \| बैंक` | No formal word is really used, so the everyday one is shown large |
| `ankle 1: टखना` | No `\|`: the everyday words of a dictionary stay beside it |
| `table 1: = @ rows, data` | The Hindi that is there is right. This adds only the words after `@` |
| `thorough 3: -` | No Hindi is to be shown, not even a synonym's |
| `beat 10: विस्पंद!` | A real word that the list does not have, such as a schoolbook term. The build counts these |

The build stops at a line it cannot read and names it, and lists every word it left out
for not being in use.

## What to write

- What a Hindi newspaper, a schoolbook or a teacher would say for **this meaning**. Never a
  translation of the English definition.
- A formal word only if it is really used, and an everyday word wherever there is one.
- Verbs end in करना, होना or another infinitive.
- `-` for what Hindi has no word for and nobody will look up: a play in baseball, a part of
  a coat of arms.
- Nothing obscene. An insult is described as one: *… के प्रति अपशब्द*.
