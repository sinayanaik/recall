# Recall — Setup Guide

Recall is a static cards-and-notes study app backed by **your own Supabase project**. No build step, no framework, no npm — you serve a folder and the app runs.

> [!NOTE]
> **Looking for how to *use* Recall?** It's documented inside the app: open the **☰** menu → **? Help & Guide**. Thirteen sections cover opening files, notes, PDFs, the pen and the Canvas, studying, keyboard shortcuts, swipe gestures, editing and formatting, clozes, images, quick notes, progress, the All Cards panel, sync, offline behaviour, card format and themes.
>
> **This README is the setup guide, and nothing else.**

> [!TIP]
> **What things are called.** Your library holds **files**, and each file has four parts — **Cards**, **Notes**, **PDFs** and **Canvas** (pages you write on with a pen). The database and the code still call a file a *deck* (the `decks` table, `deckId`), because renaming stored names would break every existing library and backup. [`NOMENCLATURE.md`](NOMENCLATURE.md) maps each name the app shows to the names in the data and the code.

---

## Contents

- [Before you start](#before-you-start)
- [Step 1 — Put the files on a web server](#step-1--put-the-files-on-a-web-server)
- [Step 2 — Create a Supabase project](#step-2--create-a-supabase-project)
- [Step 3 — Run the setup SQL](#step-3--run-the-setup-sql)
  - [Already set up? Add the reading log tables](#already-set-up-add-the-reading-log-tables)
- [Step 4 — Let accounts sign in](#step-4--let-accounts-sign-in)
- [Step 5 — Copy your API credentials](#step-5--copy-your-api-credentials)
- [Step 6 — Connect the app and create your account](#step-6--connect-the-app-and-create-your-account)
- [Verify the setup](#verify-the-setup)
- [Troubleshooting](#troubleshooting)
- [Upgrading an existing install](#upgrading-an-existing-install)
- [Cloud bucket — papers and images in your own S3 bucket](#cloud-bucket--papers-and-images-in-your-own-s3-bucket)
- [More than one person on one project](#more-than-one-person-on-one-project)
- [Browser extensions — bringing web pages in](#browser-extensions--bringing-web-pages-in)
- [Notes for self-hosters](#notes-for-self-hosters)
- [Reference — what the SQL creates](#reference--what-the-sql-creates)
- [Reference — files in this repo](#reference--files-in-this-repo)

---

## Before you start

Recall is two halves, and it needs both:

| | What | Why |
|---|---|---|
| **The files** | This folder, served over HTTP | The app itself |
| **A backend** | A free [Supabase](https://supabase.com) project | Accounts, file sync, image hosting |

There is **no local-only mode.** The first screen asks for a Supabase URL and key, and nothing behind it opens until you sign in. Your files are then stored on the device *and* mirrored to your project — the local copy is what makes it work offline, but the project is not optional.

**You need:** a Supabase account, and any way to serve a folder over HTTP. About ten minutes, most of it waiting for the project to provision.

**Your data stays yours.** It's your Supabase project; there is no service in the middle. Row Level Security scopes every row to the account that created it, so several people can share one deployment without seeing each other's libraries.

**Everything the app needs to start is in this repo.** The libraries the first render depends on — marked, DOMPurify, KaTeX (with its fonts), Prism (with 46 grammars) and supabase-js — are served from `vendor/`, same-origin, and precached before the service worker takes over. So the app opens with no network at all, on a connection that hangs, and on a network that blocks `cdn.jsdelivr.net` outright.

They used to be parser-blocking `<script>` tags pointed at that CDN, which meant a blocked or merely *hanging* CDN gave you a blank page — nothing in this app paints before its JavaScript runs. Worse, the worker cached them under a name containing the commit sha, so **every release threw them away**, and any launch without a connection between the update and the next successful download had nothing to load.

The heavy on-demand libraries (Mermaid, JSZip, nomnoml, Turndown) are still fetched from `cdn.jsdelivr.net` the first time you draw a diagram, import an EPUB or a zip of Markdown files, or paste rich text — but they now live in a cache a release does not touch, so they are downloaded once rather than once per deploy. Until one has been fetched at least once, that one feature degrades: a diagram renders as its source. Everything else works — including backups, restores and `.recall` packages, which use the app's own zip reader and writer and never wait on the CDN.

**Sign-in still needs the network**, once. After that the session is stored on the device, and a launch with no connection opens straight into your library.

---

## Step 1 — Put the files on a web server

There's nothing to build. Deploy the folder as-is.

The one thing a deploy has to do is give each release a version, because versioned assets (`src/main.js?v=…`) are cached first and never revalidated. On GitHub Pages that is handled for you by `.github/workflows/deploy.yml`, which stamps the commit SHA in at publish time — see [Notes for self-hosters](#notes-for-self-hosters) if you deploy some other way.

> [!IMPORTANT]
> **Don't open `index.html` by double-clicking it.** On a `file://` URL Supabase Auth rejects the origin *and* the service worker refuses to register, so you get neither sign-in nor offline support. It must be served over HTTP.

Pick whichever suits you:

| | How | HTTPS | Installable + offline |
|---|---|---|---|
| **Local** | `cd recall && python3 -m http.server 8080`, then open `http://localhost:8080` | no | **yes** — `localhost` counts as a secure context |
| **Local, reached from your phone over Wi-Fi** | Same command, open `http://192.168.x.x:8080` | no | **no** — a bare LAN IP is not a secure context, so the service worker never registers |
| **GitHub Pages** | Push the repo → **Settings → Pages** → set **Source** to **GitHub Actions** → `https://<user>.github.io/<repo>/` | yes | yes |
| **Netlify / Vercel** | Drag the folder into Netlify Drop, or connect the repo. Leave the build command and output directory **empty** | yes | yes |

To try the installable PWA on a phone, use one of the HTTPS rows. The LAN-IP route looks like it works and then silently has no offline cache.

---

## Step 2 — Create a Supabase project

1. Go to [supabase.com](https://supabase.com) and sign in.
2. **New project.** Any name and region will do; pick the region nearest you.
3. Save the database password it gives you somewhere safe. The app never uses it, but you'll want it if you ever connect with a SQL client.
4. **Wait for provisioning to finish.** The SQL Editor in the next step will error on a project that is still starting up.

Nothing else in the dashboard needs configuring yet — Auth is enabled by default.

---

## Step 3 — Run the setup SQL

In your project, open **SQL Editor → New query**. Copy **everything** in the block below, paste it in, and click **Run**.

This is the only SQL you need — one run creates all eleven tables, every column, the views the reading log is read through, the indexes the sync depends on, all Row Level Security policies, and the two private storage buckets (`images` and `documents`) with their policies. The same thing also ships in this repo as **`supabase_setup.sql`** if you'd rather copy from the file; the two are identical.

> [!TIP]
> **It's safe to re-run, and safe on a project that already holds files.** Every statement is guarded or additive, so this is also the upgrade path — run it again after pulling a new version of Recall.
>
> Expect a wall of `NOTICE: … already exists, skipping`. That is what success looks like. Only a line beginning **`ERROR`** is a failure.

```sql
-- ============================================================================
-- Recall — complete Supabase setup. Run this ONE file and nothing else.
-- ============================================================================
-- Paste the whole thing into your project's SQL Editor (Supabase Dashboard →
-- SQL Editor → New query) and run it. It creates every table, column, index,
-- Row Level Security policy and Storage bucket the app needs.
--
-- SAFE TO RE-RUN, and safe on a project that already holds decks. Every
-- statement is guarded or additive, so this file is also the upgrade path:
-- re-run it after pulling a new version of Recall to pick up whatever is new.
-- Lines reading `NOTICE: … already exists, skipping` are what success looks
-- like; only a line beginning `ERROR` is a failure.
--
-- Requires Supabase Auth to be enabled (it is, by default). Each account sees
-- only its own decks, cards, notes, tombstones and images.
--
-- This is the only SQL file in the repo. It replaced seven per-feature files
-- (supabase_schema, _image_storage, _deck_notes, _deck_categories,
-- _deck_tombstones, _quick_notes, _style_settings) and is a strict superset of
-- all of them, so an older setup note that names one of those just means: run
-- this instead.
--
-- Upgrading a deployment old enough to predate authentication? Run this file,
-- then read section 8 at the bottom — there is one manual step.
-- ============================================================================


-- ============================================================================
-- 1. decks — one row per deck
-- ============================================================================
CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  -- A "/"-delimited folder path, e.g. 'Math/Calculus/Derivatives'. A legacy
  -- flat category is simply a single-segment path, so no data migration is
  -- ever needed when folders are introduced.
  category TEXT NOT NULL DEFAULT 'Uncategorized',
  -- The deck's freeform markdown study notes.
  notes TEXT NOT NULL DEFAULT '',
  -- Deck-level JSON bag: nine keys belonging to six unrelated features. It is
  -- not the quick_notes-only column this comment used to describe, and the
  -- difference matters to anyone reasoning about a sync — the whole column is
  -- sent on every deck push, so every writer has to merge rather than replace
  -- (src/sync/document-sync.js, mergeDeckMeta). What lives in here:
  --
  --   pdf                  the attached PDF's name, size, page count, sha256
  --                        and storage path — a deck with this key has a
  --                        PDF tab, and it is only ever written, never
  --                        removed ("Remove from cloud" sets offloaded: true)
  --   pdfHighlights        one record per highlight on that PDF: page, colour,
  --                        quads, and two independent stamps (at, noteAt).
  --                        `kind` says what it is — words (with a `style`:
  --                        underline, strike, squiggly or box, and a `hex`
  --                        colour of the reader's own), a region, ink, or a
  --                        shape (`shape`: a line, arrow, box, ellipse,
  --                        callout, text box or sticky note, in points)
  --   deletedHighlightIds  { id: iso } tombstones, so a deleted highlight
  --                        stays deleted across devices
  --   pdfToc               a contents read out of the pages, cached so
  --                        re-opening the deck does not scan them again
  --   readingPosition      where the reader got to, with its own `at`
  --   bookmark             the one spot they marked, with its own `at`
  --   linkIds              every id this deck answers to for [[links]] —
  --                        a union across devices, never one device's list
  --   quickNoteCategories  the quick_notes board's managed subject set
  --   noteAnchors          { cardId: anchor }, where each pinned note came from
  --   pdfBlocks            the draggable markdown blocks on a paper's pages,
  --                        each with its page, its rectangle in that page's
  --                        own POINTS, and its text. Points rather than pixels
  --                        for the reason the quads above are: a position in
  --                        the document survives a zoom and a second device
  --   deletedBlockIds      { id: iso } tombstones, so a block deleted on one
  --                        device stays deleted on the others
  --
  -- A handwritten notebook is the deck's OTHER document: `notebook`, in the same
  -- shape as `pdf` above, holding blank paper this app generated. Two slots
  -- rather than one, because a deck reading somebody's preprint wants pages of
  -- its own beside it — with one slot it was told "this deck already has a PDF".
  -- Its pages are still a real document's pages and its handwriting is still
  -- pdfHighlights like any other; a record's `doc` says which of the two it is a
  -- coordinate into, and no `doc` means the deck's own paper, which is what
  -- every record written before the second slot existed already meant.
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  current_card_index INT DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_accessed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  -- the app never sets user_id explicitly — it relies on this default. Without
  -- it every insert would leave user_id NULL and be rejected by the WITH CHECK
  -- of the "Users manage own decks" policy in section 6.
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Columns added after the first release. No-ops on a table this file just
-- created; on an older project these are what bring it up to date.
ALTER TABLE decks ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Uncategorized';
ALTER TABLE decks ALTER COLUMN category SET DEFAULT 'Uncategorized';
ALTER TABLE decks ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE decks ALTER COLUMN notes SET DEFAULT '';
ALTER TABLE decks ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE decks ALTER COLUMN meta SET DEFAULT '{}'::jsonb;
ALTER TABLE decks ADD COLUMN IF NOT EXISTS current_card_index INT DEFAULT 0;
ALTER TABLE decks ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE decks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE decks ADD COLUMN IF NOT EXISTS last_accessed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
-- Paired with the ADD above for the same reason category/notes/meta/user_id are:
-- ADD COLUMN IF NOT EXISTS is a no-op on a project that already has the column,
-- so it cannot give one a default it never had. The superseded
-- supabase_deck_categories.sql carried this line and this file did not, which is
-- the one thing that stopped it being a strict superset of the older per-feature
-- files it replaces.
ALTER TABLE decks ALTER COLUMN last_accessed_at SET DEFAULT NOW();

-- Added WITHOUT NOT NULL, deliberately. auth.uid() is NULL in the SQL Editor
-- (there is no request context), so on a table that already has rows a NOT NULL
-- column with that default fails outright with "column contains null values".
-- Section 8 tightens it once those rows have an owner.
ALTER TABLE decks ADD COLUMN IF NOT EXISTS user_id UUID DEFAULT auth.uid();
ALTER TABLE decks ALTER COLUMN user_id SET DEFAULT auth.uid();


-- ============================================================================
-- 2. cards — one row per flashcard
-- ============================================================================
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  -- Order within the deck.
  position INT NOT NULL,
  -- 'known' / 'review' / NULL for uncategorised.
  status TEXT,
  -- Free per-card subject label used by the quick_notes board. NULL on regular
  -- study cards, which use `status` instead.
  category TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  -- Load-bearing: the sync merges PER CARD on this timestamp, not per deck, so
  -- two devices editing different cards in the same deck no longer overwrite
  -- each other. Do not add a trigger to it — see section 5.
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE cards ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE cards ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

-- A card with no deck is unreachable: it cannot satisfy the policy in section 6
-- (which derives ownership from its deck) and no query in the app would return
-- it. Tightened only when the table is actually clean.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cards WHERE deck_id IS NULL) THEN
    RAISE NOTICE 'cards.deck_id left nullable: % orphan row(s) have no deck. Delete them, then re-run this file.',
      (SELECT COUNT(*) FROM cards WHERE deck_id IS NULL);
  ELSE
    ALTER TABLE cards ALTER COLUMN deck_id SET NOT NULL;
  END IF;
END $$;


-- ============================================================================
-- 3. deleted_decks — cross-device delete tombstones
-- ============================================================================
-- A deletion recorded only in one device's localStorage gets undone by the next
-- device that syncs a copy it still holds. This shared list is what every
-- device checks before treating an absent cloud row as "mine is newer,
-- re-create it". Nothing prunes it automatically, on purpose: a deletion has to
-- outlive any device that might still be holding a stale copy of the deck.
CREATE TABLE IF NOT EXISTS deleted_decks (
  deck_id TEXT PRIMARY KEY,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deleted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE deleted_decks ALTER COLUMN user_id SET DEFAULT auth.uid();

-- Earlier versions declared user_id without a foreign key, so tombstones
-- outlived the account that made them. Skipped if any row already points at a
-- user that no longer exists.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deleted_decks_user_id_fkey' AND conrelid = 'deleted_decks'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM deleted_decks d
    WHERE d.user_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = d.user_id)
  ) THEN
    ALTER TABLE deleted_decks
      ADD CONSTRAINT deleted_decks_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;


-- ============================================================================
-- 4. app_style_settings — one row PER USER, id = that user's auth uid
-- ============================================================================
-- This table predates authentication and originally held a single shared row,
-- id = 'global'. On a deployment with more than one account that meant whoever
-- synced last silently overwrote everyone else's fonts, sizes and layout. The
-- legacy row is kept READABLE — an account that has never synced a style of its
-- own still inherits it — but is no longer writable.
CREATE TABLE IF NOT EXISTS app_style_settings (
  id TEXT PRIMARY KEY DEFAULT 'global',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE app_style_settings ALTER COLUMN settings SET DEFAULT '{}'::jsonb;

-- The app writes a flat JSON object of CSS-variable values. Anything else (an
-- array, a bare string) would be applied as garbage on every device that synced
-- it, so reject it at the door.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'app_style_settings_object' AND conrelid = 'app_style_settings'::regclass
  ) THEN
    ALTER TABLE app_style_settings
      ADD CONSTRAINT app_style_settings_object CHECK (jsonb_typeof(settings) = 'object');
  END IF;
END $$;

-- Unlike decks and cards, this table's updated_at is only ever displayed
-- ("Loaded <date>" in the style panel), never compared, so a trigger is safe
-- here and keeps the value honest even if a client forgets to send it.
CREATE OR REPLACE FUNCTION set_app_style_settings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_app_style_settings_updated_at ON app_style_settings;
CREATE TRIGGER set_app_style_settings_updated_at
  BEFORE UPDATE ON app_style_settings
  FOR EACH ROW
  EXECUTE FUNCTION set_app_style_settings_updated_at();


-- ============================================================================
-- 4b. app_storage_settings — one row PER USER: the keys to their PDF bucket
-- ============================================================================
-- PDFs live in an S3-compatible bucket the reader supplies (README → PDF
-- storage). Its four values used to be pasted into each device separately and
-- kept in that browser alone, so a phone that had never been given them could
-- not open a single paper the laptop had uploaded. This row is what carries
-- them to every device the account signs in on.
--
-- s3_config is { endpoint, bucket, region, accessKeyId, secretAccessKey }, or
-- NULL, which means "forgotten": the reader pressed Forget on some device, and
-- every other device drops its copy on its next sync. A missing row means the
-- account never set a bucket up.
--
-- The secret key is a real secret. Row Level Security below confines the row
-- to its own account; anyone who administers this project can still read it,
-- which is why the README asks for a token scoped to the one bucket.
CREATE TABLE IF NOT EXISTS app_storage_settings (
  user_id UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  s3_config JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'app_storage_settings_object' AND conrelid = 'app_storage_settings'::regclass
  ) THEN
    ALTER TABLE app_storage_settings
      ADD CONSTRAINT app_storage_settings_object
      CHECK (s3_config IS NULL OR jsonb_typeof(s3_config) = 'object');
  END IF;
END $$;

-- No updated_at trigger here, unlike app_style_settings above: devices COMPARE
-- this value to decide whose keys are newer, and the client writes it
-- deliberately — the same reason decks and cards have none (see section 5).

-- ============================================================================
-- 4c. reading_stats — one row PER DEVICE: reading progress and time spent
-- ============================================================================
-- What each device measured on its own: active time in the app (per day, per
-- file and per part), and how far through each file's Notes and PDFs the reader
-- got there — percent, chapters, the furthest point. Measured and stored on the
-- device first; this row is that device's copy, so the others can show it.
--
-- Each device writes ONLY its own row (device_id is the app's random per-browser
-- id), and every device reads all of them and adds them up — time summed, the
-- newest position taken, the furthest point kept. So two devices reading at
-- once can never overwrite each other's minutes, and there is nothing to merge
-- on the way in. A device's reading SPEED is not in here: each device estimates
-- "time left" from its own.
--
-- Optional, like section 9: without this table the app keeps each device's
-- stats on that device and says so on Home.
CREATE TABLE IF NOT EXISTS reading_stats (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_label TEXT,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, device_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reading_stats_object' AND conrelid = 'reading_stats'::regclass
  ) THEN
    ALTER TABLE reading_stats
      ADD CONSTRAINT reading_stats_object
      CHECK (jsonb_typeof(stats) = 'object');
  END IF;
END $$;

-- No updated_at trigger either: the device writes the moment its stats last
-- changed. The primary key leads with user_id, so it is also the index the
-- one query this table sees (every row of one account) needs.

-- ============================================================================
-- 4d. library_folders — one row PER USER: the folders in My Files
-- ============================================================================
-- A folder has no row of its own in `decks`: it is the `category` path of the
-- files inside it. So a folder with nothing in it yet had nowhere to live but
-- the browser it was made in — it never reached another device, and a new
-- device never saw it. This row is the account's list of folders:
--
--   { "<folder path>": { "at": <ms since epoch>, "deleted": <true|false> } }
--
-- Every device merges it with its own list path by path on each sync, the
-- newer `at` winning, so a folder made on one device and deleted on another
-- settles the same way everywhere. Folders that hold files also persist through
-- those files' `category`; this row is what keeps the empty ones.
CREATE TABLE IF NOT EXISTS library_folders (
  user_id UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  folders JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'library_folders_object' AND conrelid = 'library_folders'::regclass
  ) THEN
    ALTER TABLE library_folders
      ADD CONSTRAINT library_folders_object
      CHECK (jsonb_typeof(folders) = 'object');
  END IF;
END $$;

-- ============================================================================
-- 4e. app_callout_types — one row PER USER: the callouts they made themselves
-- ============================================================================
-- New callout… in the / menu makes a callout of the reader's own: a name, a
-- logo (an emoji or symbol) and a colour, written in the Notes as
-- `> [!recipe] Title`. The Markdown alone says only "recipe"; this row is what
-- tells every device of the account how a recipe callout looks.
--
-- types is a list of { id, label, icon, color: [r, g, b], updatedAt } — and
-- { id, deleted: true, updatedAt } for one that was deleted, so the deletion
-- reaches the other devices. Every device merges it with its own list callout
-- by callout, the newer updatedAt winning (src/cloud/callout-sync.js).
CREATE TABLE IF NOT EXISTS app_callout_types (
  user_id UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  types JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'app_callout_types_array' AND conrelid = 'app_callout_types'::regclass
  ) THEN
    ALTER TABLE app_callout_types
      ADD CONSTRAINT app_callout_types_array
      CHECK (jsonb_typeof(types) = 'array');
  END IF;
END $$;


-- ============================================================================
-- 4f. The reading log — one row per stretch of reading, three small tables
-- ============================================================================
-- How long each chapter of a file's Notes and PDFs took, by hand and with the
-- teleprompter, on every device (src/stats/reading-log.js). It used to live
-- inside each file (decks.meta.readingLog), which meant a whole file was
-- uploaded again every few minutes someone read it, and nothing could ask it a
-- question across files or across days. Here it is plain rows SQL can add up.
--
-- This section is self-contained and only ever ADDS: tables, columns,
-- indexes, constraints, views, triggers on its own tables and policies on its
-- own tables. It drops, deletes and alters nothing that already holds data, so
-- it is safe to run on its own on a project that is already set up (README →
-- "Already set up? Add the reading log tables"), and safe to run again.
--
-- Optional, like reading_stats: without these tables the app keeps the reading
-- log on the device and says so in the Reading log sheet. The app moves the
-- logs that are still inside files into these tables by itself, and takes them
-- out of the file only once the rows are safely here.
--
--   reading_sessions         one row per stretch of reading on ONE chapter, in
--                            one mode (hand | teleprompter), on one device —
--                            closed when the chapter, the mode or the part
--                            changes, after two idle minutes, or at ten minutes.
--                            `id` is made by the app, so a retry never counts
--                            twice. pos_from/pos_to say WHERE it was read (words
--                            into the Notes, pages into the PDF), and the
--                            chapter_* columns what the chapter was then.
--   reading_chapter_aliases  "the chapter logged as X is now Y" — a heading
--                            renamed, or one moved by hand in the sheet
--                            (source 'manual', which an automatic match never
--                            overrides). It speaks for reading that ended by
--                            its updated_at.
--   reading_log_resets       Reset log…: rows of that part that ended before
--                            reset_at are no longer counted, wherever they come
--                            from — even a phone that was offline at the time.
--
-- And three views for reading it, which keep to Row Level Security:
--
--   reading_chapter_totals   per file, part and chapter — what the app reads
--   reading_file_pace        per file and part: time and words/pages, by mode
--   reading_daily            per day (the reader's own day) and file
CREATE TABLE IF NOT EXISTS reading_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  part_kind TEXT NOT NULL,
  mode TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_label TEXT,
  started_at TIMESTAMP WITH TIME ZONE NOT NULL,
  ended_at TIMESTAMP WITH TIME ZONE NOT NULL,
  local_day DATE NOT NULL,
  tz_offset_min INTEGER NOT NULL DEFAULT 0,
  active_ms BIGINT NOT NULL DEFAULT 0,
  units DOUBLE PRECISION NOT NULL DEFAULT 0,
  pos_from DOUBLE PRECISION,
  pos_to DOUBLE PRECISION,
  part_total DOUBLE PRECISION,
  chapter_key TEXT NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  chapter_index INTEGER NOT NULL DEFAULT -1,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  chapter_start DOUBLE PRECISION NOT NULL DEFAULT 0,
  chapter_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  chapter_sig TEXT NOT NULL DEFAULT '',
  finished_at TIMESTAMP WITH TIME ZONE,
  legacy BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reading_sessions_valid' AND conrelid = 'reading_sessions'::regclass
  ) THEN
    ALTER TABLE reading_sessions
      ADD CONSTRAINT reading_sessions_valid
      CHECK (
        part_kind IN ('notes', 'pdf')
        AND mode IN ('hand', 'teleprompter')
        AND active_ms >= 0
        AND units >= 0
        AND ended_at >= started_at
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reading_chapter_aliases (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, deck_id, part_key, from_key)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reading_chapter_aliases_valid' AND conrelid = 'reading_chapter_aliases'::regclass
  ) THEN
    ALTER TABLE reading_chapter_aliases
      ADD CONSTRAINT reading_chapter_aliases_valid
      CHECK (source IN ('auto', 'manual') AND from_key <> to_key);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reading_log_resets (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  reset_at TIMESTAMP WITH TIME ZONE NOT NULL,
  PRIMARY KEY (user_id, deck_id, part_key)
);

-- Every read the app makes leads with user_id (Row Level Security) and then
-- the file; analysis by day leads with the day.
CREATE INDEX IF NOT EXISTS reading_sessions_file_idx
  ON reading_sessions (user_id, deck_id, part_key, ended_at);
CREATE INDEX IF NOT EXISTS reading_sessions_day_idx
  ON reading_sessions (user_id, local_day);

-- A row sent twice keeps the newer copy. The reading log moved out of a file is
-- one row per device and chapter, re-sent whenever an older copy of that file
-- turns up somewhere: an older copy must never shrink what a newer one said.
-- A chapter finished stays finished, at the first time it was.
CREATE OR REPLACE FUNCTION reading_sessions_keep_newer() RETURNS trigger AS $$
BEGIN
  IF NEW.ended_at < OLD.ended_at THEN
    RETURN OLD;
  END IF;
  IF OLD.finished_at IS NOT NULL AND (NEW.finished_at IS NULL OR NEW.finished_at > OLD.finished_at) THEN
    NEW.finished_at := OLD.finished_at;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_sessions_keep_newer
  BEFORE UPDATE ON reading_sessions
  FOR EACH ROW EXECUTE FUNCTION reading_sessions_keep_newer();

-- A reset only ever moves later; a chapter moved by hand is never moved back
-- by an automatic match.
CREATE OR REPLACE FUNCTION reading_log_resets_keep_later() RETURNS trigger AS $$
BEGIN
  IF NEW.reset_at < OLD.reset_at THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_log_resets_keep_later
  BEFORE UPDATE ON reading_log_resets
  FOR EACH ROW EXECUTE FUNCTION reading_log_resets_keep_later();

CREATE OR REPLACE FUNCTION reading_chapter_aliases_keep_manual() RETURNS trigger AS $$
BEGIN
  IF OLD.source = 'manual' AND NEW.source = 'auto' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_chapter_aliases_keep_manual
  BEFORE UPDATE ON reading_chapter_aliases
  FOR EACH ROW EXECUTE FUNCTION reading_chapter_aliases_keep_manual();

-- Each account sees and writes only its own reading.
ALTER TABLE reading_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_chapter_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_log_resets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own reading sessions" ON reading_sessions;
DROP POLICY IF EXISTS "Users manage own chapter aliases" ON reading_chapter_aliases;
DROP POLICY IF EXISTS "Users manage own reading log resets" ON reading_log_resets;

CREATE POLICY "Users manage own reading sessions" ON reading_sessions
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users manage own chapter aliases" ON reading_chapter_aliases
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users manage own reading log resets" ON reading_log_resets
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- The rows that count: after the part's last reset, each under the chapter it
-- means now — one hop through the aliases (the app rewrites a chain to its end
-- whenever it adds a link), and only for rows that ended by the time the alias
-- was made: once headings have moved, a key can name another chapter than it
-- did, and what was read under it since is already filed under the right key.
-- security_invoker makes every view below run as the reader, so Row Level
-- Security applies to it exactly as to the tables.
CREATE OR REPLACE VIEW reading_sessions_counted WITH (security_invoker = true) AS
SELECT
  s.id,
  s.user_id,
  s.deck_id,
  s.part_key,
  s.part_kind,
  s.mode,
  s.device_id,
  s.device_label,
  s.started_at,
  s.ended_at,
  s.local_day,
  s.active_ms,
  s.units,
  s.pos_from,
  s.pos_to,
  s.part_total,
  COALESCE(a.to_key, s.chapter_key) AS chapter_key,
  s.chapter_key AS logged_chapter_key,
  s.chapter_title,
  s.chapter_index,
  s.chapter_count,
  s.chapter_start,
  s.chapter_units,
  s.chapter_sig,
  s.finished_at,
  s.legacy
FROM reading_sessions s
LEFT JOIN reading_chapter_aliases a
  ON a.user_id = s.user_id AND a.deck_id = s.deck_id AND a.part_key = s.part_key AND a.from_key = s.chapter_key
  AND s.ended_at <= a.updated_at
LEFT JOIN reading_log_resets r
  ON r.user_id = s.user_id AND r.deck_id = s.deck_id AND r.part_key = s.part_key
WHERE r.reset_at IS NULL OR s.ended_at > r.reset_at;

-- One row per file, part and chapter: what the Reading log sheet shows. The
-- chapter's title, place and fingerprint are the ones read most recently.
CREATE OR REPLACE VIEW reading_chapter_totals WITH (security_invoker = true) AS
SELECT
  user_id,
  deck_id,
  part_key,
  chapter_key,
  (array_agg(chapter_title ORDER BY ended_at DESC))[1] AS chapter_title,
  (array_agg(chapter_index ORDER BY ended_at DESC))[1] AS chapter_index,
  (array_agg(chapter_start ORDER BY ended_at DESC))[1] AS chapter_start,
  (array_agg(chapter_units ORDER BY ended_at DESC))[1] AS chapter_units,
  (array_agg(chapter_sig ORDER BY ended_at DESC))[1] AS chapter_sig,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_units,
  COALESCE(SUM(units) FILTER (WHERE mode = 'teleprompter'), 0) AS tp_units,
  MIN(started_at) AS first_at,
  MAX(ended_at) AS last_at,
  MIN(finished_at) AS finished_at,
  COUNT(DISTINCT device_id)::INTEGER AS devices,
  COUNT(*)::INTEGER AS sessions
FROM reading_sessions_counted
GROUP BY user_id, deck_id, part_key, chapter_key;

-- One row per file and part: how fast it has been read, by hand and with the
-- teleprompter. ms_per_unit is milliseconds per word (Notes) or per page (PDF).
CREATE OR REPLACE VIEW reading_file_pace WITH (security_invoker = true) AS
SELECT
  user_id,
  deck_id,
  part_key,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_units,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'teleprompter'), 0) AS tp_units,
  SUM(active_ms) FILTER (WHERE mode = 'hand') / NULLIF(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_ms_per_unit,
  MIN(started_at) AS first_at,
  MAX(ended_at) AS last_at
FROM reading_sessions_counted
GROUP BY user_id, deck_id, part_key;

-- One row per day and file, the day being the reader's own (local_day is
-- written by the device, in its time zone). Rows moved out of files
-- (legacy = true) have no day of their own — they are filed under the day
-- they were last read — so a per-day chart may want WHERE NOT legacy.
CREATE OR REPLACE VIEW reading_daily WITH (security_invoker = true) AS
SELECT
  c.user_id,
  c.local_day,
  c.deck_id,
  (array_agg(d.title))[1] AS file_title,
  SUM(c.active_ms)::BIGINT AS ms,
  COALESCE(SUM(c.active_ms) FILTER (WHERE c.mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(c.active_ms) FILTER (WHERE c.mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(c.units) FILTER (WHERE c.part_kind = 'notes'), 0) AS words,
  COALESCE(SUM(c.units) FILTER (WHERE c.part_kind = 'pdf'), 0) AS pages,
  COUNT(*)::INTEGER AS sessions,
  BOOL_OR(c.legacy) AS has_legacy
FROM reading_sessions_counted c
LEFT JOIN decks d ON d.id = c.deck_id AND d.user_id = c.user_id
GROUP BY c.user_id, c.local_day, c.deck_id;

COMMENT ON TABLE reading_sessions IS 'The reading log: one row per stretch of reading on one chapter of a file''s Notes or a PDF, in one mode (hand/teleprompter), on one device. id is made by the app so a retry never counts twice; an update never replaces a row with an older copy (trigger). pos_* say where it was read, chapter_* what the chapter was then.';
COMMENT ON TABLE reading_chapter_aliases IS 'Reading log: the chapter logged as from_key is now to_key (a renamed heading, or moved by hand: source manual, never overridden by an automatic match).';
COMMENT ON TABLE reading_log_resets IS 'Reading log: Reset log… on one part of one file. Sessions of that part that ended before reset_at are not counted (see reading_sessions_counted).';

-- Questions to ask it in the SQL Editor (the editor runs as the project owner,
-- so it sees every account: add WHERE user_id = '<your auth uid>' to see
-- yours):
--
--   Minutes read per day, last 30 days:
--     SELECT local_day, ROUND(SUM(ms) / 60000.0) AS minutes
--       FROM reading_daily WHERE local_day > CURRENT_DATE - 30
--      GROUP BY local_day ORDER BY local_day;
--
--   Time per file, most read first:
--     SELECT file_title, ROUND(SUM(ms) / 3600000.0, 1) AS hours
--       FROM reading_daily GROUP BY deck_id, file_title ORDER BY hours DESC;
--
--   The slowest chapters of one file (minutes per 1,000 words or per page):
--     SELECT chapter_title, ROUND((hand_ms + tp_ms) / 60000.0) AS minutes,
--            ROUND((hand_ms / NULLIF(hand_units, 0)) / 60.0, 1) AS sec_per_unit
--       FROM reading_chapter_totals WHERE deck_id = '<file id>'
--      ORDER BY sec_per_unit DESC NULLS LAST;
--
--   What hour of the day you read:
--     SELECT EXTRACT(HOUR FROM (started_at AT TIME ZONE 'UTC') + make_interval(mins => tz_offset_min)) AS hour,
--            ROUND(SUM(active_ms) / 60000.0) AS minutes
--       FROM reading_sessions WHERE NOT legacy GROUP BY 1 ORDER BY 1;
-- End of 4f.

-- ============================================================================
-- 5. Indexes
-- ============================================================================
-- Chosen from the queries the app actually issues. Note that RLS means EVERY
-- query is implicitly filtered by user_id, so a useful index has to LEAD with
-- it — an index on the sort column alone can satisfy neither half.
--
--   deck list, paged      decks          ORDER BY updated_at DESC
--   My Decks library      decks          ORDER BY last_accessed_at DESC
--   card download         cards          WHERE deck_id IN (…) ORDER BY position
--   card push             cards          WHERE deck_id = …
--   tombstone check       deleted_decks  paged read

CREATE INDEX IF NOT EXISTS decks_user_id_updated_at_idx
  ON decks (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS decks_user_id_last_accessed_at_idx
  ON decks (user_id, last_accessed_at DESC);

-- The single most important one. Postgres does NOT index a foreign key column
-- for you, and every sync reads cards by deck_id — including the per-deck card
-- count on the My Decks list, which is one count per deck. Without this, each of
-- those is a sequential scan of the entire cards table. `position` is included
-- so the ORDER BY comes free.
CREATE INDEX IF NOT EXISTS cards_deck_id_position_idx
  ON cards (deck_id, position);

CREATE INDEX IF NOT EXISTS deleted_decks_user_id_idx
  ON deleted_decks (user_id);

-- Superseded by the two user_id-leading indexes above, and unusable in their
-- own right: nothing filters by category server-side (the app filters the
-- fetched list on the device), and a bare last_accessed_at index cannot satisfy
-- the RLS user_id predicate. Dropping them removes write overhead on every save.
DROP INDEX IF EXISTS decks_category_last_accessed_at_idx;
DROP INDEX IF EXISTS decks_last_accessed_at_idx;

-- ----------------------------------------------------------------------------
-- No updated_at trigger on decks or cards — on purpose.
-- ----------------------------------------------------------------------------
-- The app writes both timestamps explicitly and depends on the exact values. A
-- push writes the deck row FIRST stamped at the UNIX epoch, and only rewrites it
-- with the real time once every card has landed, so an interrupted sync leaves
-- the deck looking un-synced and retriable instead of "current" with cards
-- missing. A BEFORE UPDATE trigger setting updated_at = NOW() would overwrite
-- that sentinel and quietly break crash recovery, and would also defeat the
-- per-card merge, which compares the cloud timestamp against the local one.


-- ============================================================================
-- 6. Row Level Security
-- ============================================================================
ALTER TABLE decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE deleted_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_style_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_storage_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_callout_types ENABLE ROW LEVEL SECURITY;

-- Postgres has no CREATE POLICY IF NOT EXISTS, so each policy is dropped first
-- — which is also what lets re-running this file repair a deployment whose
-- policies have drifted. The wide-open "Anyone can …" policies of the pre-auth
-- releases are dropped by name too: leaving even one in place would OR itself
-- with the per-user policy below and expose every row to every visitor.
DROP POLICY IF EXISTS "Anyone can read decks" ON decks;
DROP POLICY IF EXISTS "Anyone can insert decks" ON decks;
DROP POLICY IF EXISTS "Anyone can update decks" ON decks;
DROP POLICY IF EXISTS "Anyone can delete decks" ON decks;
DROP POLICY IF EXISTS "Anyone can read cards" ON cards;
DROP POLICY IF EXISTS "Anyone can insert cards" ON cards;
DROP POLICY IF EXISTS "Anyone can update cards" ON cards;
DROP POLICY IF EXISTS "Anyone can delete cards" ON cards;
DROP POLICY IF EXISTS "Anyone can read app style settings" ON app_style_settings;
DROP POLICY IF EXISTS "Anyone can insert app style settings" ON app_style_settings;
DROP POLICY IF EXISTS "Anyone can update app style settings" ON app_style_settings;
DROP POLICY IF EXISTS "Anyone can delete app style settings" ON app_style_settings;
DROP POLICY IF EXISTS "Signed-in users manage app style settings" ON app_style_settings;

DROP POLICY IF EXISTS "Users manage own decks" ON decks;
DROP POLICY IF EXISTS "Users manage own cards" ON cards;
DROP POLICY IF EXISTS "Users manage own deck tombstones" ON deleted_decks;
DROP POLICY IF EXISTS "Users manage own app style settings" ON app_style_settings;
DROP POLICY IF EXISTS "Users manage own storage settings" ON app_storage_settings;
DROP POLICY IF EXISTS "Users manage own reading stats" ON reading_stats;
DROP POLICY IF EXISTS "Users manage own folders" ON library_folders;
DROP POLICY IF EXISTS "Users manage own callout types" ON app_callout_types;

-- auth.uid() is wrapped in a scalar subquery in every policy below. Called
-- bare, it is re-evaluated once PER ROW; as `(select auth.uid())` the planner
-- hoists it into an InitPlan and runs it once for the whole statement. That is
-- the difference between a fast and a slow bulk upsert — cards go up 50 rows at
-- a time — and it matters most in the cards policy, whose predicate is itself a
-- subquery.

CREATE POLICY "Users manage own decks" ON decks
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Ownership is derived from the parent deck rather than duplicated onto every
-- card, so a deck can never leave its cards behind. This is the predicate that
-- needs cards_deck_id_position_idx to be quick.
CREATE POLICY "Users manage own cards" ON cards
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM decks
      WHERE decks.id = cards.deck_id AND decks.user_id = (select auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM decks
      WHERE decks.id = cards.deck_id AND decks.user_id = (select auth.uid())
    )
  );

CREATE POLICY "Users manage own deck tombstones" ON deleted_decks
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- A user reads their own row plus the legacy shared 'global' one, and may write
-- ONLY their own.
CREATE POLICY "Users manage own app style settings" ON app_style_settings
  FOR ALL TO authenticated
  USING (id = (select auth.uid())::text OR id = 'global')
  WITH CHECK (id = (select auth.uid())::text);

-- Strictly one's own row: unlike the style table there is no shared fallback,
-- because what is in here is a credential.
CREATE POLICY "Users manage own storage settings" ON app_storage_settings
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Every device of the account reads every row and writes its own.
CREATE POLICY "Users manage own reading stats" ON reading_stats
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- One's own folder list, and nobody else's.
CREATE POLICY "Users manage own folders" ON library_folders
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- One's own callouts, and nobody else's.
CREATE POLICY "Users manage own callout types" ON app_callout_types
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));


-- ============================================================================
-- 7. File storage — the `images` and `documents` buckets
-- ============================================================================
-- Pasted, dropped, picked and EPUB-imported images live in your own project
-- rather than a third-party host, which is also what makes deleting one from
-- inside the app possible.
INSERT INTO storage.buckets (id, name, public)
VALUES ('images', 'images', false)
ON CONFLICT (id) DO NOTHING;

-- ── Making the buckets private ──────────────────────────────────────────────
--
-- The `images` bucket shipped public-read, because a rendered `![](url)` had no
-- signed-in context to sign with. It does now: the app resolves a signed URL at
-- render time (src/cloud/storage-urls.js) and falls back to the canonical URL,
-- which its service worker answers from cache, when it cannot.
--
-- The bucket is NOT recreated, renamed or migrated. It is the same bucket,
-- holding the same objects at the same paths — one UPDATE flips the flag, and
-- the policy swap below replaces open read with owner-scoped read. Every URL
-- already sitting in your notes stays byte-identical; only anonymous read goes
-- away. Safe to re-run: an already-private bucket is updated to private again.
--
-- ORDER MATTERS. Run this file only AFTER deploying an app build that resolves
-- signed URLs — on an older build, every image in every note goes blank the
-- moment this statement lands.
UPDATE storage.buckets SET public = false WHERE id IN ('images', 'documents');

-- ── The `documents` bucket ──────────────────────────────────────────────────
--
-- Native PDF decks keep the original PDF as the document rather than extracting
-- it (see README → Documents). Its own bucket, private from the start, so a
-- paper is never anonymously readable and the storage panel can account for
-- documents separately from figures.
INSERT INTO storage.buckets (id, name, public)
VALUES ('documents', 'documents', false)
ON CONFLICT (id) DO NOTHING;

-- ── ...and how large a paper it will take ───────────────────────────────────
--
-- The app refuses a PDF over 100MB before it reads a byte of it
-- (MAX_DOCUMENT_BYTES, src/documents/pdf-store.js) and this bucket declared no
-- limit at all, which does NOT mean "no limit" — it means the project-wide
-- default applies, and on a new Supabase project that is 50MB. So a 60MB paper
-- passed the app's own check, imported, rendered, and then failed at the upload:
-- the deck is left readable on that one device with "it's on this device, but
-- not in the cloud", which is the honest message for a network failure and a
-- confusing one for a file that will never fit however many times you retry.
--
-- Stated here so the two agree. A separate UPDATE rather than a column on the
-- INSERT above, so a project that already has the bucket picks it up too, and
-- re-running the file is a no-op either way.
--
-- NOTE: a bucket cannot exceed the project's own upload limit, which lives in
-- the dashboard under Settings → Storage. If yours is still at 50MB, raise it
-- there as well or this line has no effect beyond documenting the intent.
UPDATE storage.buckets SET file_size_limit = 104857600 WHERE id = 'documents';

-- Dropped and recreated by name, exactly like the table policies in section 6 —
-- NOT skipped when already present. An earlier version of this section guarded
-- each policy with `IF NOT EXISTS … THEN CREATE`, which quietly made re-running
-- this file a no-op for anyone whose project had already been set up: a project
-- that ran the older supabase_image_storage.sql kept that file's bare
-- `auth.uid()` bodies forever, so the InitPlan hoisting explained in section 6
-- never reached the one workload that needs it most — an EPUB import inserts a
-- storage object per figure, hundreds in a row, and a bare auth.uid() in the
-- INSERT policy is re-evaluated for every one of them.
--
-- Policies are not data: dropping and recreating them loses nothing, and the
-- whole block is one statement, so the tables are never left uncovered.
DO $$
BEGIN
  -- A signed-in user may write only into a folder named after their own uid
  -- (the app prefixes every upload path with auth.uid()), so one account's
  -- session can never write into — or, via the delete policy, remove from —
  -- another account's images.
  --
  -- Only the FIRST path segment is checked, which is what lets the app file
  -- uploads into per-source subfolders underneath it:
  --   {uid}/books/{book-slug}--{importId}/{NNNN}-{figure}.webp   (EPUB import)
  --   {uid}/decks/{deck-slug}--{localDeckId}/{ts}-{rand}.webp   (paste/drop)
  --   {uid}/unfiled/{ts}-{rand}.webp                            (no owner yet)
  -- No policy change is needed for that nesting, and objects still sitting at
  -- the old flat {uid}/{ts}-{rand}.ext remain readable and deletable.
  DROP POLICY IF EXISTS "Authenticated users can upload their own images" ON storage.objects;
  DROP POLICY IF EXISTS "Authenticated users can delete their own images" ON storage.objects;
  DROP POLICY IF EXISTS "Anyone can view images" ON storage.objects;
  DROP POLICY IF EXISTS "Authenticated users can read their own images" ON storage.objects;
  DROP POLICY IF EXISTS "Authenticated users can upload their own documents" ON storage.objects;
  DROP POLICY IF EXISTS "Authenticated users can delete their own documents" ON storage.objects;
  DROP POLICY IF EXISTS "Authenticated users can read their own documents" ON storage.objects;

  CREATE POLICY "Authenticated users can upload their own images"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id = 'images'
      AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

  CREATE POLICY "Authenticated users can delete their own images"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
      bucket_id = 'images'
      AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

  -- Read used to be open to anyone, because a rendered `![](url)` carried no
  -- signed-in context to authenticate with. The app now signs each URL at
  -- render time from the session it already has (src/cloud/storage-urls.js),
  -- so read can be scoped exactly like write is — to the uid folder the object
  -- sits in. The canonical URL in the markdown is unchanged and still works as
  -- an identifier; it simply no longer serves bytes to a stranger who has it.
  --
  -- This policy is also what makes createSignedUrls work at all: signing is
  -- itself a read, so a user who cannot SELECT an object cannot sign it either.
  CREATE POLICY "Authenticated users can read their own images"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
      bucket_id = 'images'
      AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

  -- Two, not three, for the documents bucket -- and the missing one is the
  -- point. PDFs are no longer uploaded here. They go to an S3-compatible
  -- bucket the reader supplies (src/cloud/s3-files.js), because one paper can
  -- outweigh a hundred figures and a handful of them will spend the free
  -- tier's whole gigabyte; Cloudflare R2 is 10GB, costs nothing, and asks for
  -- no sign-in.
  --
  -- The bucket itself STAYS, and so do read and delete, because the papers
  -- uploaded before that change are still in it. They are still filed as
  --   {uid}/pdfs/{paper-slug}--{importId}/{name}.pdf
  -- so the first-segment check covers them exactly as it does images. SELECT is
  -- what keeps those decks opening; DELETE is what lets Storage & Data move
  -- them into Drive and give the space back. Dropping INSERT is what stops the
  -- bucket growing again in the meantime.
  --
  -- An INSERT policy left over from an older run of this file is removed by the
  -- DROP block above, so re-running this is what actually closes it.
  CREATE POLICY "Authenticated users can delete their own documents"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
      bucket_id = 'documents'
      AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

  CREATE POLICY "Authenticated users can read their own documents"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
      bucket_id = 'documents'
      AND (storage.foldername(name))[1] = (select auth.uid())::text
    );
EXCEPTION
  -- Some projects don't let the SQL Editor's role alter storage.objects. The
  -- EXCEPTION block is a subtransaction, so the DROPs above roll back with it
  -- and the existing policies are left exactly as they were — a project that
  -- can't be upgraded keeps working instead of ending up with no policies and
  -- no image uploads at all.
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Storage policies left unchanged: this role may not alter storage.objects. Existing policies (if any) still apply; otherwise add them under Dashboard → Storage → Policies.';
END $$;


-- ============================================================================
-- 8. Claiming existing rows — pre-auth deployments only
-- ============================================================================
-- If decks.user_id was only just added, to a table that already had rows, then
-- those rows have no owner: RLS hides them from every account, so the app shows
-- an empty library while the data sits there untouched. This file cannot guess
-- who they belong to, so it leaves the column nullable and raises a notice.
--
-- Find your uuid in Authentication → Users, claim the rows, then re-run this
-- file to have the column tightened to NOT NULL:
--
--   UPDATE decks SET user_id = '<your-auth-user-uuid>' WHERE user_id IS NULL;
--
-- Cards need nothing — they inherit ownership through their deck.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM decks WHERE user_id IS NULL) THEN
    RAISE NOTICE 'decks.user_id left nullable: % row(s) have no owner and are hidden by RLS. Run the UPDATE in the comment above this block, then re-run this file.',
      (SELECT COUNT(*) FROM decks WHERE user_id IS NULL);
  ELSE
    ALTER TABLE decks ALTER COLUMN user_id SET NOT NULL;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'decks_user_id_fkey' AND conrelid = 'decks'::regclass
    ) THEN
      ALTER TABLE decks
        ADD CONSTRAINT decks_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;


-- ============================================================================
-- 9. Sync — which device wrote what, and live updates
-- ============================================================================
-- Two additions the sync uses when they are there; an older project without
-- them still syncs (the app notices each one missing and goes without it).
--
-- last_device — the name of the device that last wrote the deck ("Chrome on
-- Android"), so the sync report can say where a change came from.
ALTER TABLE decks ADD COLUMN IF NOT EXISTS last_device TEXT;

-- One copy per deck, and nothing else. A pre-release build of this section kept
-- every earlier version of each deck in a deck_revisions table; that is gone —
-- the sync merges edits instead of keeping copies of them — and these lines take
-- it out of any project that ran that build. No-ops everywhere else.
DROP TRIGGER IF EXISTS record_deck_revision ON decks;
DROP TRIGGER IF EXISTS record_deck_revision_on_delete ON decks;
DROP FUNCTION IF EXISTS record_deck_revision();
DROP TABLE IF EXISTS deck_revisions;

-- Live updates — a change made on one device appears on the others within
-- seconds instead of at their next timed sync. Adds `decks` to Supabase's
-- Realtime publication (Row Level Security still decides who hears what).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'decks'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE decks;
  END IF;
END $$;


-- ============================================================================
-- Done. One thing left, in the dashboard rather than here:
-- Authentication → Providers → Email → turn OFF "Confirm email", so the app's
-- own "Create account" button signs you straight in.
-- ============================================================================

COMMENT ON TABLE decks IS 'One row per deck. `category` is a "/"-delimited folder path; `meta` is a JSON bag (quickNoteCategories, noteAnchors); `notes` holds the deck''s freeform markdown study notes.';
COMMENT ON TABLE cards IS 'One row per flashcard, ordered within its deck by `position`. `status` is known/review/NULL; `category` is the quick_notes subject label. `updated_at` drives the per-card sync merge.';
COMMENT ON TABLE deleted_decks IS 'Durable cross-device delete tombstones. Never pruned automatically — a deletion must outlive any device still holding a stale copy.';
COMMENT ON TABLE app_style_settings IS 'Per-user layout/typography settings (row id = auth.uid()), plus a legacy shared ''global'' row that accounts with no style of their own inherit. The theme is stored here too, as a `theme` key holding a theme ID (e.g. ''dark-amoled'') alongside the ''desktop''/''mobile'' profiles, so a device that syncs its style down also gets the theme that went with it. Colour VALUES are still not included — those live in CSS, keyed off that ID.';
COMMENT ON TABLE app_storage_settings IS 'Per-user keys to the S3-compatible bucket that holds PDFs (row key = auth.uid()), so they are pasted once per account rather than once per device. s3_config NULL means the reader pressed Forget; updated_at is written by the client and compared, so it has no trigger.';
COMMENT ON TABLE reading_stats IS 'Per-device reading progress and active time (row key = auth.uid() + the app''s device id). Each device writes only its own row and reads all of them; Home adds them up. updated_at is written by the client.';
COMMENT ON TABLE library_folders IS 'Per-user list of My Files folders (row key = auth.uid()), so a folder with no files in it yet reaches every device. folders is { path: { at, deleted } }, merged path by path with the newer `at` winning; updated_at is written by the client.';
COMMENT ON TABLE app_callout_types IS 'Per-user list of the callouts the reader made from the / menu (row key = auth.uid()): { id, label, icon, color, updatedAt }, or { id, deleted, updatedAt } for a deleted one, merged callout by callout with the newer updatedAt winning; updated_at is written by the client.';
```

---

### Already set up? Add the reading log tables

A project set up before the reading log moved into its own tables needs **only this block**. Run it in **SQL Editor → New query** the same way. It is section 4f of the file above, word for word, so running the whole file again instead does exactly the same thing.

It is **non-destructive**: it only creates (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE VIEW`/`FUNCTION`/`TRIGGER`) and sets policies on its own three new tables. It never drops, deletes from or alters a table that already holds data, and running it twice changes nothing. Your files are not touched by the SQL at all. The app moves each file's old reading log into the new tables by itself, and takes it out of the file only after the rows are safely stored.

A **new** project needs nothing extra: Step 3 already includes it.

```sql
-- ============================================================================
-- 4f. The reading log — one row per stretch of reading, three small tables
-- ============================================================================
-- How long each chapter of a file's Notes and PDFs took, by hand and with the
-- teleprompter, on every device (src/stats/reading-log.js). It used to live
-- inside each file (decks.meta.readingLog), which meant a whole file was
-- uploaded again every few minutes someone read it, and nothing could ask it a
-- question across files or across days. Here it is plain rows SQL can add up.
--
-- This section is self-contained and only ever ADDS: tables, columns,
-- indexes, constraints, views, triggers on its own tables and policies on its
-- own tables. It drops, deletes and alters nothing that already holds data, so
-- it is safe to run on its own on a project that is already set up (README →
-- "Already set up? Add the reading log tables"), and safe to run again.
--
-- Optional, like reading_stats: without these tables the app keeps the reading
-- log on the device and says so in the Reading log sheet. The app moves the
-- logs that are still inside files into these tables by itself, and takes them
-- out of the file only once the rows are safely here.
--
--   reading_sessions         one row per stretch of reading on ONE chapter, in
--                            one mode (hand | teleprompter), on one device —
--                            closed when the chapter, the mode or the part
--                            changes, after two idle minutes, or at ten minutes.
--                            `id` is made by the app, so a retry never counts
--                            twice. pos_from/pos_to say WHERE it was read (words
--                            into the Notes, pages into the PDF), and the
--                            chapter_* columns what the chapter was then.
--   reading_chapter_aliases  "the chapter logged as X is now Y" — a heading
--                            renamed, or one moved by hand in the sheet
--                            (source 'manual', which an automatic match never
--                            overrides). It speaks for reading that ended by
--                            its updated_at.
--   reading_log_resets       Reset log…: rows of that part that ended before
--                            reset_at are no longer counted, wherever they come
--                            from — even a phone that was offline at the time.
--
-- And three views for reading it, which keep to Row Level Security:
--
--   reading_chapter_totals   per file, part and chapter — what the app reads
--   reading_file_pace        per file and part: time and words/pages, by mode
--   reading_daily            per day (the reader's own day) and file
CREATE TABLE IF NOT EXISTS reading_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  part_kind TEXT NOT NULL,
  mode TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_label TEXT,
  started_at TIMESTAMP WITH TIME ZONE NOT NULL,
  ended_at TIMESTAMP WITH TIME ZONE NOT NULL,
  local_day DATE NOT NULL,
  tz_offset_min INTEGER NOT NULL DEFAULT 0,
  active_ms BIGINT NOT NULL DEFAULT 0,
  units DOUBLE PRECISION NOT NULL DEFAULT 0,
  pos_from DOUBLE PRECISION,
  pos_to DOUBLE PRECISION,
  part_total DOUBLE PRECISION,
  chapter_key TEXT NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  chapter_index INTEGER NOT NULL DEFAULT -1,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  chapter_start DOUBLE PRECISION NOT NULL DEFAULT 0,
  chapter_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  chapter_sig TEXT NOT NULL DEFAULT '',
  finished_at TIMESTAMP WITH TIME ZONE,
  legacy BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reading_sessions_valid' AND conrelid = 'reading_sessions'::regclass
  ) THEN
    ALTER TABLE reading_sessions
      ADD CONSTRAINT reading_sessions_valid
      CHECK (
        part_kind IN ('notes', 'pdf')
        AND mode IN ('hand', 'teleprompter')
        AND active_ms >= 0
        AND units >= 0
        AND ended_at >= started_at
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reading_chapter_aliases (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, deck_id, part_key, from_key)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reading_chapter_aliases_valid' AND conrelid = 'reading_chapter_aliases'::regclass
  ) THEN
    ALTER TABLE reading_chapter_aliases
      ADD CONSTRAINT reading_chapter_aliases_valid
      CHECK (source IN ('auto', 'manual') AND from_key <> to_key);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reading_log_resets (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  reset_at TIMESTAMP WITH TIME ZONE NOT NULL,
  PRIMARY KEY (user_id, deck_id, part_key)
);

-- Every read the app makes leads with user_id (Row Level Security) and then
-- the file; analysis by day leads with the day.
CREATE INDEX IF NOT EXISTS reading_sessions_file_idx
  ON reading_sessions (user_id, deck_id, part_key, ended_at);
CREATE INDEX IF NOT EXISTS reading_sessions_day_idx
  ON reading_sessions (user_id, local_day);

-- A row sent twice keeps the newer copy. The reading log moved out of a file is
-- one row per device and chapter, re-sent whenever an older copy of that file
-- turns up somewhere: an older copy must never shrink what a newer one said.
-- A chapter finished stays finished, at the first time it was.
CREATE OR REPLACE FUNCTION reading_sessions_keep_newer() RETURNS trigger AS $$
BEGIN
  IF NEW.ended_at < OLD.ended_at THEN
    RETURN OLD;
  END IF;
  IF OLD.finished_at IS NOT NULL AND (NEW.finished_at IS NULL OR NEW.finished_at > OLD.finished_at) THEN
    NEW.finished_at := OLD.finished_at;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_sessions_keep_newer
  BEFORE UPDATE ON reading_sessions
  FOR EACH ROW EXECUTE FUNCTION reading_sessions_keep_newer();

-- A reset only ever moves later; a chapter moved by hand is never moved back
-- by an automatic match.
CREATE OR REPLACE FUNCTION reading_log_resets_keep_later() RETURNS trigger AS $$
BEGIN
  IF NEW.reset_at < OLD.reset_at THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_log_resets_keep_later
  BEFORE UPDATE ON reading_log_resets
  FOR EACH ROW EXECUTE FUNCTION reading_log_resets_keep_later();

CREATE OR REPLACE FUNCTION reading_chapter_aliases_keep_manual() RETURNS trigger AS $$
BEGIN
  IF OLD.source = 'manual' AND NEW.source = 'auto' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER reading_chapter_aliases_keep_manual
  BEFORE UPDATE ON reading_chapter_aliases
  FOR EACH ROW EXECUTE FUNCTION reading_chapter_aliases_keep_manual();

-- Each account sees and writes only its own reading.
ALTER TABLE reading_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_chapter_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_log_resets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own reading sessions" ON reading_sessions;
DROP POLICY IF EXISTS "Users manage own chapter aliases" ON reading_chapter_aliases;
DROP POLICY IF EXISTS "Users manage own reading log resets" ON reading_log_resets;

CREATE POLICY "Users manage own reading sessions" ON reading_sessions
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users manage own chapter aliases" ON reading_chapter_aliases
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users manage own reading log resets" ON reading_log_resets
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- The rows that count: after the part's last reset, each under the chapter it
-- means now — one hop through the aliases (the app rewrites a chain to its end
-- whenever it adds a link), and only for rows that ended by the time the alias
-- was made: once headings have moved, a key can name another chapter than it
-- did, and what was read under it since is already filed under the right key.
-- security_invoker makes every view below run as the reader, so Row Level
-- Security applies to it exactly as to the tables.
CREATE OR REPLACE VIEW reading_sessions_counted WITH (security_invoker = true) AS
SELECT
  s.id,
  s.user_id,
  s.deck_id,
  s.part_key,
  s.part_kind,
  s.mode,
  s.device_id,
  s.device_label,
  s.started_at,
  s.ended_at,
  s.local_day,
  s.active_ms,
  s.units,
  s.pos_from,
  s.pos_to,
  s.part_total,
  COALESCE(a.to_key, s.chapter_key) AS chapter_key,
  s.chapter_key AS logged_chapter_key,
  s.chapter_title,
  s.chapter_index,
  s.chapter_count,
  s.chapter_start,
  s.chapter_units,
  s.chapter_sig,
  s.finished_at,
  s.legacy
FROM reading_sessions s
LEFT JOIN reading_chapter_aliases a
  ON a.user_id = s.user_id AND a.deck_id = s.deck_id AND a.part_key = s.part_key AND a.from_key = s.chapter_key
  AND s.ended_at <= a.updated_at
LEFT JOIN reading_log_resets r
  ON r.user_id = s.user_id AND r.deck_id = s.deck_id AND r.part_key = s.part_key
WHERE r.reset_at IS NULL OR s.ended_at > r.reset_at;

-- One row per file, part and chapter: what the Reading log sheet shows. The
-- chapter's title, place and fingerprint are the ones read most recently.
CREATE OR REPLACE VIEW reading_chapter_totals WITH (security_invoker = true) AS
SELECT
  user_id,
  deck_id,
  part_key,
  chapter_key,
  (array_agg(chapter_title ORDER BY ended_at DESC))[1] AS chapter_title,
  (array_agg(chapter_index ORDER BY ended_at DESC))[1] AS chapter_index,
  (array_agg(chapter_start ORDER BY ended_at DESC))[1] AS chapter_start,
  (array_agg(chapter_units ORDER BY ended_at DESC))[1] AS chapter_units,
  (array_agg(chapter_sig ORDER BY ended_at DESC))[1] AS chapter_sig,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_units,
  COALESCE(SUM(units) FILTER (WHERE mode = 'teleprompter'), 0) AS tp_units,
  MIN(started_at) AS first_at,
  MAX(ended_at) AS last_at,
  MIN(finished_at) AS finished_at,
  COUNT(DISTINCT device_id)::INTEGER AS devices,
  COUNT(*)::INTEGER AS sessions
FROM reading_sessions_counted
GROUP BY user_id, deck_id, part_key, chapter_key;

-- One row per file and part: how fast it has been read, by hand and with the
-- teleprompter. ms_per_unit is milliseconds per word (Notes) or per page (PDF).
CREATE OR REPLACE VIEW reading_file_pace WITH (security_invoker = true) AS
SELECT
  user_id,
  deck_id,
  part_key,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_units,
  COALESCE(SUM(active_ms) FILTER (WHERE mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(units) FILTER (WHERE mode = 'teleprompter'), 0) AS tp_units,
  SUM(active_ms) FILTER (WHERE mode = 'hand') / NULLIF(SUM(units) FILTER (WHERE mode = 'hand'), 0) AS hand_ms_per_unit,
  MIN(started_at) AS first_at,
  MAX(ended_at) AS last_at
FROM reading_sessions_counted
GROUP BY user_id, deck_id, part_key;

-- One row per day and file, the day being the reader's own (local_day is
-- written by the device, in its time zone). Rows moved out of files
-- (legacy = true) have no day of their own — they are filed under the day
-- they were last read — so a per-day chart may want WHERE NOT legacy.
CREATE OR REPLACE VIEW reading_daily WITH (security_invoker = true) AS
SELECT
  c.user_id,
  c.local_day,
  c.deck_id,
  (array_agg(d.title))[1] AS file_title,
  SUM(c.active_ms)::BIGINT AS ms,
  COALESCE(SUM(c.active_ms) FILTER (WHERE c.mode = 'hand'), 0)::BIGINT AS hand_ms,
  COALESCE(SUM(c.active_ms) FILTER (WHERE c.mode = 'teleprompter'), 0)::BIGINT AS tp_ms,
  COALESCE(SUM(c.units) FILTER (WHERE c.part_kind = 'notes'), 0) AS words,
  COALESCE(SUM(c.units) FILTER (WHERE c.part_kind = 'pdf'), 0) AS pages,
  COUNT(*)::INTEGER AS sessions,
  BOOL_OR(c.legacy) AS has_legacy
FROM reading_sessions_counted c
LEFT JOIN decks d ON d.id = c.deck_id AND d.user_id = c.user_id
GROUP BY c.user_id, c.local_day, c.deck_id;

COMMENT ON TABLE reading_sessions IS 'The reading log: one row per stretch of reading on one chapter of a file''s Notes or a PDF, in one mode (hand/teleprompter), on one device. id is made by the app so a retry never counts twice; an update never replaces a row with an older copy (trigger). pos_* say where it was read, chapter_* what the chapter was then.';
COMMENT ON TABLE reading_chapter_aliases IS 'Reading log: the chapter logged as from_key is now to_key (a renamed heading, or moved by hand: source manual, never overridden by an automatic match).';
COMMENT ON TABLE reading_log_resets IS 'Reading log: Reset log… on one part of one file. Sessions of that part that ended before reset_at are not counted (see reading_sessions_counted).';

-- Questions to ask it in the SQL Editor (the editor runs as the project owner,
-- so it sees every account: add WHERE user_id = '<your auth uid>' to see
-- yours):
--
--   Minutes read per day, last 30 days:
--     SELECT local_day, ROUND(SUM(ms) / 60000.0) AS minutes
--       FROM reading_daily WHERE local_day > CURRENT_DATE - 30
--      GROUP BY local_day ORDER BY local_day;
--
--   Time per file, most read first:
--     SELECT file_title, ROUND(SUM(ms) / 3600000.0, 1) AS hours
--       FROM reading_daily GROUP BY deck_id, file_title ORDER BY hours DESC;
--
--   The slowest chapters of one file (minutes per 1,000 words or per page):
--     SELECT chapter_title, ROUND((hand_ms + tp_ms) / 60000.0) AS minutes,
--            ROUND((hand_ms / NULLIF(hand_units, 0)) / 60.0, 1) AS sec_per_unit
--       FROM reading_chapter_totals WHERE deck_id = '<file id>'
--      ORDER BY sec_per_unit DESC NULLS LAST;
--
--   What hour of the day you read:
--     SELECT EXTRACT(HOUR FROM (started_at AT TIME ZONE 'UTC') + make_interval(mins => tz_offset_min)) AS hour,
--            ROUND(SUM(active_ms) / 60000.0) AS minutes
--       FROM reading_sessions WHERE NOT legacy GROUP BY 1 ORDER BY 1;
-- End of 4f.
```

---

## Step 4 — Let accounts sign in

**Authentication → Providers → Email → turn "Confirm email" OFF.**

Recall's sign-in screen has its own **Create account** button. With email confirmation on, that button creates the account but sign-in then fails until someone clicks a link in an email — which, on a fresh project with no SMTP configured, never arrives. Turning it off makes account creation immediate.

If you'd rather leave confirmation on, create users by hand instead — **Authentication → Users → Add user** — since dashboard-created users are confirmed straight away.

---

## Step 5 — Copy your API credentials

**Project Settings → API.** You need two values:

| Field | Looks like |
|---|---|
| **Project URL** | `https://abcdefghijklm.supabase.co` |
| **anon / public key** | `sb_publishable_…` or `eyJ…` — a long string |

Two things to know:

- **The anon key is meant to be public.** It ships in the client of every Supabase app; Row Level Security is what protects your data, not key secrecy.
- **Never use the `service_role` key.** It bypasses RLS entirely, and pasting it into a browser app would expose every account's data to anyone who opens the page.

> The app's setup form requires a URL of the form `https://<something>.supabase.co`. A custom domain, or a self-hosted Supabase on another hostname, is rejected by that check.

---

## Step 6 — Connect the app and create your account

1. Open the app. The **Connect your Supabase project** screen appears.
2. Paste the **Project URL** and the **anon key**, then click **Connect**.
3. The **Sign In** screen appears. Click **Create account**, enter an email and password, and submit.
4. The app loads.

> [!WARNING]
> **Connect does not verify your credentials.** It only checks their shape — an `https://….supabase.co` URL and a key of at least 20 characters — then saves them to `localStorage`. A mistyped or truncated key is accepted here and fails at sign-in instead, with `Invalid API key`. If that happens, use **Change Supabase project** at the bottom of the sign-in screen and paste both values again.

The credentials live in this browser's `localStorage`, so later visits skip setup and go straight to sign-in. Each browser and device needs connecting once.

---

## Verify the setup

Five checks, in order. Each exercises a different part of what you just configured, so the first one that fails tells you where to look.

| # | Do this | Expected | If it fails |
|---|---|---|---|
| 1 | Sign in | The app loads | Steps 4–6: credentials, or email confirmation |
| 2 | **My Files → ＋ New file**, name it, type a line in Notes | The header pill reads **Saved on device** | Local storage only — nothing to do with Supabase. Check the browser isn't in a private window with storage blocked |
| 3 | Click **Sync Now** | The pill turns **Synced** | Step 3 — the SQL didn't run, or ran on a different project |
| 4 | In Supabase, **Table Editor → decks** | Your file is there (each file is one row in `decks`), `user_id` filled in | Same as above |
| 5 | Paste an image into a card or the notes | It uploads and renders within a second or two | Step 3 — section 7 of the SQL (the `images` bucket, and its read policy — a private bucket with no read policy uploads fine and shows nothing) |
| 6 | **☰ → App Info → Check my setup** | Every row ticked | Each row names the missing table, column, policy or bucket and what to re-run |

Step 6 is the fastest of the six: it probes the project directly — every table and column this version needs, the RLS policies, the `images` bucket, and whether your account can actually see its own decks — and tells you which part of `supabase_setup.sql` didn't take. It reads only; it never writes. It also runs itself once shortly after your first sign-in, so a half-applied schema announces itself instead of just quietly not working.

Two more worth doing if you plan to use more than one device:

- **Sign in on a second device** and click Sync Now. The file should appear.
- **Delete a file on one device**, sync both. It must stay deleted — that's the `deleted_decks` tombstone table doing its job.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Setup screen rejects the URL | It isn't `https://<ref>.supabase.co` | Copy it verbatim from Project Settings → API — no trailing slash, no path |
| Sign-in fails: **Invalid API key** | The anon key is truncated or from another project. Connect never verified it, so this is where a bad paste surfaces | **Change Supabase project**, re-paste both values |
| Sign-in fails: **Invalid login credentials** | The key is fine — the email/password is wrong, or the account doesn't exist | Use **Create account**, or add the user under Authentication → Users |
| Account created, but it says the email isn't confirmed | "Confirm email" is still on | Step 4 |
| **Create account** says "Check your email for a confirmation link" | "Confirm email" is on, and the account genuinely exists but can't sign in yet | Step 4, or click the link. On a project with no SMTP configured that mail never arrives, so turning confirmation off is the real fix |
| **Create account** says the email already has an account | It does — Supabase hides this behind a fake success, so the app infers it from an empty `identities` list | Switch to Sign In |
| "Couldn't load the sign-in library" on launch | `vendor/supabase-js` didn't load — a content blocker, or a half-finished install | Reload. If you already have files on the device the app opens them anyway and only sync is paused. **Don't** use "Change Supabase project" — your saved settings aren't the problem |
| "Recall couldn't load some files it needs: …" on a near-blank screen | One of the vendored libraries is missing from the install | Reload on a working connection. The named file is the one to look for in devtools → Network |
| Signed out on one device after signing out on another | It used to be one sign-out for every device: `signOut()` defaults to a GLOBAL scope and revokes every refresh token the account has anywhere. The button says "Sign out", on one device, beside that device's decks — so it signs out `scope: "local"` now | Nothing to do. A sign-out ends the session on the device it was pressed on |
| Quick notes missing after signing out and back in | Two causes. The quick notes file always has the same id, so a "deleted" record an older build left for it in `deleted_decks` was obeyed again at every sign-in; and Sign Out used to clear the device without syncing first | Fixed: that record no longer applies to this file and is removed, and Sign Out syncs first and names anything it could not send. Notes already gone from the cloud are only where a copy is: My Files → ⋯ → Recently deleted, a library Backup, or another device that still shows them (it puts them back once it has updated) |
| Pill reads **Signed out · tap to sign in** | The session lapsed (a refresh token expires after long disuse) | Tap it and sign in again. Nothing was lost — the files are on the device |
| Something says the app is running a "mixed build" | The service worker had to serve one release's files under another release's URL, usually after a release picked up on a poor connection | Reload on a working connection |
| Sync seems to happen less often than expected | Auto-sync is per-device. It defaults to every 5 minutes, but an explicit **Off** is remembered | ☰ → the auto-sync interval control |
| `NOTICE: … already exists, skipping` when running the SQL | The schema was already applied | Nothing to do — that's a successful re-run. Only `ERROR` lines matter |
| `NOTICE: decks.user_id left nullable: N row(s) have no owner` | A pre-auth project's existing decks have no owner, so RLS hides them | See [Upgrading an existing install](#upgrading-an-existing-install) |
| Library looks empty, but Table Editor shows decks | Those rows' `user_id` is NULL, or belongs to another account | Same as above |
| Files save locally, **Sync Now** fails | Schema missing, or the app is pointed at a different project | Re-run Step 3, then check Table Editor → `decks` |
| Every image paste fails, or says "Sign in to upload images" | The `images` bucket or its policies are missing | Re-run the SQL — section 7 creates them |
| Style sync says **Style sync blocked — check app_style_settings RLS policy** | Old wide-open policies from a pre-auth deployment | Re-run the SQL; it drops and replaces them |
| Works online, broken or blank offline | No service worker — you're on `file://`, or plain HTTP on a LAN IP | Step 1: serve over HTTPS or from `localhost` |
| A file deleted on one device comes back | The `deleted_decks` table is missing | Re-run the SQL |
| **Device storage full — clear old files to keep saving** | `localStorage` quota reached | Delete files you no longer need from My Files. Cloud copies are unaffected |
| Sync spins forever on a slow connection | Every cloud call has a timeout and retries | Wait for it to fail, then click Sync Now again. Local edits are never lost by a failed sync |

---

## Upgrading an existing install

**Re-run `supabase_setup.sql`.** It brings any older project up to date on its own: each column is added with `IF NOT EXISTS`, every policy is recreated, missing indexes are created, and the wide-open `"Anyone can …"` policies of the pre-auth releases are dropped by name — leaving even one of those in place would OR itself with the per-user policy and expose every row to every visitor.

Then hard-reload the app (or close every tab) so the service worker picks up the new files.

**Why re-running matters after an update.** The schema tracks the app. The per-card sync merge needs `cards.updated_at`; the Quick Notes board needs `cards.category` and `decks.meta`; folders need `decks.category`; and the current file adds indexes the sync path depends on — in particular `cards (deck_id, position)`, without which every card download *and* every deck's card count on the My Decks list is a sequential scan of the whole `cards` table, because Postgres does not index a foreign key column for you.

**Per-source image folders need no SQL at all.** Uploads are filed into `{uid}/books/…`, `{uid}/decks/…` and `{uid}/unfiled/…` subfolders rather than one flat `{uid}/` folder, and the three storage policies work unchanged: each matches `(storage.foldername(name))[1]`, which is the *first* path segment — [`storage.foldername()` returns every folder a file belongs to](https://supabase.com/docs/guides/storage/schema/helper-functions), so `public/subfolder/avatar.png` gives `['public','subfolder']` and `[1]` is `public`. A deeper key like `{uid}/books/my-book--k3f9/0001-fig1.webp` still presents the uid as segment 1 and is accepted; the segments beneath it are unconstrained by design.

So there is nothing to migrate for the folders themselves, and **nothing about the storage policies should be loosened to accommodate the nesting** — widening the `WITH CHECK` to allow paths whose first segment isn't the uid is exactly what would let one account write into another's images. Images already sitting at the old flat `{uid}/{timestamp}-{random}.ext` keep rendering and stay deletable too, because the app resolves a stored object's path from its URL at any depth.

**⚠️ Order matters for the private-bucket change: deploy the app FIRST, then run the SQL.** Section 7 now sets `images` to private. On a build that predates the signed-URL resolver, that statement makes every image in every note go blank the moment it lands — the markdown still holds a public URL, and there is no longer anything at it. Upload the new files, hard-reload once so the service worker takes them, *then* run the SQL. Nothing in your data changes either way: the same objects stay at the same paths under the same names, and the URLs already written into your notes are byte-identical afterwards.

**The `documents` bucket is now read-only**, and holds only the PDFs uploaded before Recall moved PDF hosting out of Supabase. It keeps owner-scoped **read** and **delete** policies — read is what keeps those decks opening, delete is what lets **☰ → Cloud bucket** move them across — but it no longer has an INSERT policy, so nothing can add to it. Re-running this file drops the old upload policy. A project that never imported a PDF simply has an empty bucket, and can ignore it entirely.

**Re-running is still worth it for the storage policies.** Section 7 now drops and recreates its three policies by name, the way section 6 has always done for the table policies, instead of skipping them when they already exist. That guard made re-running a no-op for every project that was already set up — so a project that had run the older `supabase_image_storage.sql` kept that file's bare `auth.uid()` policy bodies indefinitely and never picked up the `(select auth.uid())` form, which Postgres hoists into an InitPlan and evaluates once per statement rather than once per row. An EPUB import is where that bites: it inserts one storage object per figure, hundreds in a row, each one re-running `auth.uid()` under the old bodies. Policies aren't data, so recreating them loses nothing, and if the role running the file isn't allowed to alter `storage.objects`, the whole block rolls back to whatever was already there and prints a `NOTICE` — an upgrade that can't be applied leaves image uploads working rather than stripping their policies.

**Re-run it once for the newer sync.** Section 9 adds two things the sync uses when they are there and quietly goes without when they are not:

- **`decks.last_device`** — which device last wrote each deck, so the sync report can say *"received changes from Chrome on Android"* rather than *"from the cloud"*.
- **Realtime on `decks`** — a change made on one device shows up on your others within seconds instead of at their next timed sync.

Each deck is still stored once — one row, one copy. Until the SQL has run, sync still merges every change and never overwrites one; the report just can't name devices, and other devices' changes arrive on the timer.

**Re-run it once for reading progress across devices.** Section 4c adds `reading_stats`, one row per device holding what that device measured: active time in the app, and how far through each file's Notes and PDFs you got there. Every device writes only its own row and reads all of them, so Home can show your time and your place across devices without one device ever overwriting another's minutes. Until the SQL has run, each device keeps its own progress and time, and Home says *"This device only"*. The time-left estimates never need the table: each device works them out from its own reading speed.

**Re-run it once for empty folders on every device.** Section 4d adds `library_folders`, one row per account listing the folders in My Files. A folder normally lives in the `category` of the files inside it, so a folder with nothing in it yet used to stay on the device it was made on. With the table, every sync merges each device's folders with the account's list, path by path, the newer change winning, so a folder made on one device and deleted on another ends up the same everywhere. Until the SQL has run, an empty folder stays on the device it was made on, as before.

**Run section 4f once for the reading log.** It adds `reading_sessions`, `reading_chapter_aliases` and `reading_log_resets`, plus three views (see [Already set up? Add the reading log tables](#already-set-up-add-the-reading-log-tables) for a block holding just this section). The reading log used to live inside each file (`decks.meta.readingLog`), so every few minutes of reading uploaded the whole file again. Now each stretch of reading is one small row, and you can ask SQL about your reading across files and days. A chapter keeps its minutes when its heading is renamed. Until the SQL has run, each device keeps its reading log to itself and the Reading log sheet says so. Once it has run, each file's old log is moved across the first time the file is opened.

### The one case that needs a manual step: a deployment older than authentication

On a project that predates auth, `decks` has no `user_id`, and the rows already in it have no owner. RLS then hides them from every account, so the app shows an empty library while the data sits there untouched.

The SQL can't guess who they belong to, so it adds the column, leaves it nullable, and prints:

```
NOTICE:  decks.user_id left nullable: 12 row(s) have no owner and are hidden by RLS.
```

Find your uuid under **Authentication → Users**, claim the rows, then re-run the setup SQL so the column is tightened to `NOT NULL`:

```sql
UPDATE decks SET user_id = '<your-auth-user-uuid>' WHERE user_id IS NULL;
```

Cards need nothing — they inherit ownership through their deck.

### The older per-feature SQL files

The repo used to carry seven more SQL files — `supabase_schema.sql`, `supabase_image_storage.sql`, `supabase_deck_categories.sql`, `supabase_deck_notes.sql`, `supabase_deck_tombstones.sql`, `supabase_quick_notes.sql` and `supabase_style_settings.sql`. They are gone: `supabase_setup.sql` is a verified strict superset of all of them, so following an older setup note just means running the one file instead. The only two things it does *not* create are `decks_category_last_accessed_at_idx` and `decks_last_accessed_at_idx`, which it deliberately drops — nothing filters by category server-side, and under RLS a bare `last_accessed_at` index cannot satisfy the implicit `user_id` predicate, so both were pure write overhead.

The 40-odd seeded layout defaults that `supabase_style_settings.sql` used to write into the shared `global` style row are gone with it. They were cosmetic and optional, and they duplicated `defaultStyleProfiles` in the app — a copy that had to be hand-synced and could only ever drift. The app's own built-in defaults are the single source of truth.

---

## Recovering decks lost to the old cross-device delete bug

Skip this unless a whole library vanished from every device at once. It is a runbook for a bug that no current version of the app can cause.

**What went wrong.** Every table is RLS-scoped to `auth.uid()`, so a query that reaches Supabase without a valid user token is *not* rejected — it succeeds and matches nothing. The old sync read that empty result as "every deck was deleted on another device": it removed the local copies, then wrote a row into `deleted_decks` for each one. Those rows are permanent and shared, so every other device read them as real deletions and dropped its copies too. One bad read on one device took the library everywhere.

The app no longer does any of that — it verifies the session before reading, refuses to treat an empty result as deletions, requires an absence to be seen by two syncs minutes apart, asks before any large removal, and never publishes a deletion it merely inferred. But rows written by the *old* code are still in `deleted_decks`, and they go on suppressing those decks on every device, including on a restore from backup.

**What this can and cannot get back.** It cannot resurrect deck contents from the cloud — those rows were really deleted and Postgres has nothing left to read. It removes the *block*, so a copy that survived elsewhere can come back:

- a device that still lists the decks (offline, or not synced since) re-uploads them on its next sync once the tombstones are gone — the main path, and the reason to act before syncing it;
- a Backup `.zip` restored from the app (a restore retires tombstones for the decks it brings back, so that path works either way);
- a Supabase PITR / daily backup restore, if your plan has one — the only route that recovers decks no device still holds. **Check that first** if the decks are gone everywhere; the window is time-limited.

**If a device still holds the decks, do not sync it until step 3 has run.**

The SQL Editor runs as `postgres`, not as you, so `auth.uid()` is `NULL` there and anything filtered on it would silently match nothing. Every query below resolves your id from your login email instead — replace `you@example.com` throughout. Check it resolves first; this must return exactly one row:

```sql
SELECT id, email FROM auth.users WHERE email = 'you@example.com';
```

**Step 1 — how much is tombstoned, and when.** The bug deleted a whole library at once, so it shows up as a big cluster of rows sharing a timestamp to the second. A few scattered rows are your own real deletions; leave those alone.

```sql
SELECT
  date_trunc('minute', deleted_at) AS deleted_minute,
  count(*)                         AS decks_tombstoned,
  min(deleted_at)                  AS first,
  max(deleted_at)                  AS last
FROM deleted_decks
WHERE user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com')
GROUP BY 1
ORDER BY 1 DESC;
```

**Step 2 — list the suspect rows before deleting them.** Set the window to bracket the cluster from step 1. Tombstones whose deck is still present in `decks` aren't the problem, so they're filtered out.

```sql
SELECT t.deck_id, t.deleted_at
FROM deleted_decks t
WHERE t.user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com')
  AND t.deleted_at >= '2026-01-01 00:00:00+00'   -- ← just before the incident
  AND t.deleted_at <  '2030-01-01 00:00:00+00'   -- ← just after it
  AND NOT EXISTS (SELECT 1 FROM decks d WHERE d.id = t.deck_id AND d.user_id = t.user_id)
ORDER BY t.deleted_at DESC;
```

**Step 3 — clear them.** Same predicate as step 2. Run step 2 first and check the list is what you expect; this is the irreversible half.

```sql
DELETE FROM deleted_decks t
WHERE t.user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com')
  AND t.deleted_at >= '2026-01-01 00:00:00+00'   -- ← same window as step 2
  AND t.deleted_at <  '2030-01-01 00:00:00+00'
  AND NOT EXISTS (SELECT 1 FROM decks d WHERE d.id = t.deck_id AND d.user_id = t.user_id);
```

The nuclear option clears every deletion record you have, real ones included. Only worth it if you're confident you never deliberately deleted a deck — the cost of being wrong is that decks you *did* delete come back from whichever device still holds a copy. No data is lost either way.

```sql
DELETE FROM deleted_decks
WHERE user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com');
```

**Step 4 — on each device, in this order.** Open Recall on the device that still *has* the decks and tap **Sync Now**; it re-uploads them. Confirm with step 5 that they're back in the cloud, and only then sync the other devices, so they pull rather than push.

Each device also keeps its own local copy of these tombstones, which the SQL above cannot reach. Recall retires a local tombstone once the deck is back in the cloud, so step 4 clears them on its own. On a device that stays stubbornly empty, restoring a Backup `.zip` explicitly retires them for the decks it brings back.

**Step 5 — confirm.**

```sql
SELECT
  (SELECT count(*) FROM decks
     WHERE user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com')) AS decks_in_cloud,
  (SELECT count(*) FROM deleted_decks
     WHERE user_id = (SELECT id FROM auth.users WHERE email = 'you@example.com')) AS tombstones_left;
```

Separately worth checking: deck rows whose `user_id` was never set are invisible to RLS, so the app sees them as missing no matter what `deleted_decks` says — which the old code also read as "deleted elsewhere". This should return `0`; if it doesn't, run the `UPDATE` in [the manual upgrade step](#the-one-case-that-needs-a-manual-step-a-deployment-older-than-authentication) to claim them.

```sql
SELECT count(*) AS decks_with_no_owner FROM decks WHERE user_id IS NULL;
```

---

## Cloud bucket — papers and images in your own S3 bucket

PDFs do not go to Supabase, and neither do new images. They go to **an S3-compatible bucket you supply** —
[Cloudflare R2](https://developers.cloudflare.com/r2/) (10 GB free, no charge for
downloads), Backblaze B2, or anything else that speaks the S3 API. You paste four
values once, on any one device, and every device you sign in on gets them.
Everything about it lives in its own panel, **☰ → Cloud bucket**, which loads and
works on its own — nothing there waits for the counting in **Storage & Data**.

This is optional in the sense that nothing else breaks without it: a paper you
import is written to the device *before* it is uploaded, so it opens, renders,
highlights and exports on the machine you imported it on whether or not a bucket
is set up. What the bucket buys is the second device — the phone that has never
seen the file — and a copy of the bytes that is not this one laptop.

**Why not the `documents` bucket any more.** One paper can outweigh a hundred
figures, and the file is stored whole and unmodified because a highlight is a
coordinate into *those exact bytes*. A handful of papers will spend the Supabase
free tier's entire gigabyte.

**Why not Google Drive any more.** Drive was the answer to that, and on paper it
was a good one: 15 GB, no billing account, and an OAuth Client ID is public by
design so there was no secret to store. What it did not survive was the consent
screen. A new Google Cloud project starts in **Testing** publishing status, which
admits only a hand-listed set of test users and turns everybody else away with:

> Access blocked: … has not completed the Google verification process.
> The app is currently being tested and can only be accessed by
> developer-approved testers. **Error 403: access_denied**

Publishing the project clears that (and `drive.file` needs no verification to be
published — see below if you are still on Drive). But even a published app still
needs a Google session and a consent window, and the silent token renewal that
was supposed to make that a once-ever event depends on third-party cookies, which
Safari, Firefox in strict mode and every private window refuse. So the popup
comes back, once per session, for ever. Someone opening a paper should not be
negotiating with an identity provider.

A bucket has no session and no consent screen. Every request is signed locally
from the keys you pasted.

**What this gives up, stated plainly.** Unlike a Google Client ID, an S3 secret
key really is a secret. Once it passes **Save and test** it is kept in two places:
your browser's `localStorage`, which is what every request is signed from, and
one row of your own Supabase project (`app_storage_settings`), which is how your
other devices get it. Row Level Security confines that row to your account, so
no other account on the project can read it — but whoever administers the
Supabase project can, and so can anyone who can use a browser profile you are
signed in on. It is never written into a deck or a backup. Mint the token
**scoped to the one bucket, with object read & write and nothing else**, and the
worst a leaked key reaches is the papers it was minted for.

### Setting it up

About five minutes, once. These are the Cloudflare R2 steps; B2 and the rest
differ only in where the buttons are.

1. **Create a bucket.** *R2 → Create bucket*. Any name — `recall-papers` will do.
2. **Create an API token.** *R2 → Manage API tokens → Create User API Token*.
   Give it **Object Read & Write**, and scope it to **just this bucket**. Copy the
   **Access Key ID**, the **Secret Access Key** and the **S3 endpoint**
   (`https://<account-id>.r2.cloudflarestorage.com`). The secret is shown once.
3. **Allow this site to reach the bucket.** In Recall, open
   **☰ → Cloud bucket** and press **Copy the CORS policy** — that
   puts the exact JSON on your clipboard, already filled in with the origin you
   are serving Recall from. Paste it into the bucket's CORS settings
   (*R2 → your bucket → Settings → CORS policy*). It looks like this:

   ```json
   [
     {
       "AllowedOrigins": ["https://yourname.github.io"],
       "AllowedMethods": ["GET", "PUT", "DELETE", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. **Paste the four values** into the same panel — endpoint, bucket, access key
   ID, secret — and press **Save and test**. Leave **Region** as `auto` for R2;
   B2 wants its real one, like `us-west-004`.

   The test reads the bucket **and** uploads and deletes a tiny
   `.recall-connection-test` file, because an upload is the request a
   half-finished CORS policy or a read-only token lets through the least. If it
   says connected, papers will go up.

Recall files papers under a `recall/` prefix and images under `recall-images/`,
so a bucket you already use for something else is fine.

> [!NOTE]
> **Step 3 cannot be skipped and cannot be automated.** Installing a CORS policy
> is itself an S3 call, so the browser would have to make a cross-origin request
> to set up the very permission that would allow it — it is refused before it is
> sent. Until the policy is in place every request fails, and **Save and test**
> will tell you so in those words rather than blaming your keys.

> [!IMPORTANT]
> Recall must be served over **https** for this to work at all. Signing needs
> `crypto.subtle`, which browsers withhold from pages on plain `http`.
> `localhost` counts as secure; a LAN IP over `http` does not.

**On every other device**, just sign in. The keys travel with your account: a
device that has none picks them up at its next sync — or the first time you open
a paper on it, whichever comes first — and the Storage panel says
**Keys synced to your account** once they have landed. There is no popup and
nothing to renew. (This needs the `app_storage_settings` table from Step 3; on a
project that has not re-run the SQL yet, the panel says so and the keys stay on
the device they were typed into until it has.)

**Forget these keys everywhere** does what it says: the keys are removed from the
account, and every other device drops its copy at its next sync. Nothing in the
bucket is deleted, and papers already on a device keep opening.

**Papers imported before the bucket was set up** — or while an upload could not
get through — are not stranded. At every sync, the device that holds a paper the
bucket does not have uploads it, records where it went, and tells you. The
Storage panel shows how many are waiting, on this device and elsewhere, and
**Upload them now** does it without waiting for the next sync. Only the device
that has the file can send it, so a paper waiting on your laptop reaches your
phone the next time the laptop syncs.

> [!NOTE]
> The CORS policy names **one origin** — wherever you pressed **Copy the CORS
> policy**. If you open Recall from two addresses (a custom domain and
> `github.io`, say), add both to `AllowedOrigins`, or the second one will read
> as "blocked before it was sent".

### If you are still on Google Drive

Papers already in Drive keep opening: `driveId` is never cleared, and the Drive
read path is still there for exactly this reason. Three things to know.

**If you are hitting Error 403 right now**, you do not need to wait for the move.
Go to *Google Cloud Console → APIs & Services → OAuth consent screen* and press
**Publish app** to put it **In production**. `drive.file` is a **non-sensitive**
scope — it reaches only files the app itself created — so Google's verification
process and its security assessment do not apply to it, and publishing takes
effect immediately with no review. That unblocks the account today.

**Then move the papers across.** **☰ → Cloud bucket → Papers still elsewhere**
lists everything still in Drive or in the old Supabase bucket, with
**Move them to the bucket**. For each paper, in this order:

1. The bytes are read — from this device when it has them — and **hashed**. A copy
   that is not the version the deck uses is refused, and nothing changes.
2. They go into the bucket, and the bucket's copy is **checked**, byte count and all.
3. The deck records where the paper went, and your decks **sync**.
4. Only when the deck's row **in the cloud** carries that record — so every other
   device can find the paper in the bucket — is the old copy removed. A Supabase
   copy is removed only if it is the same size as the file moved, and only when no
   other deck, on this device or in the cloud, still relies on it; the last deck to
   move frees it.

A paper that got as far as step 3 but not step 4 is shown as *waiting*: it is
already safe in the bucket, nothing has been deleted, and pressing the button
again finishes it. The panel lists every paper that did not finish, and why. Once
a paper is done it is marked done on its record (`retiredLocators`), so it is not
offered again — which is what used to keep the card from ever emptying.

**Drive copies are left in your Drive.** Google no longer lets Recall delete
there, so once a paper is safely in the bucket its Drive file is left where it is,
the paper stops being listed as elsewhere, and the panel names it so you can
delete it at drive.google.com if you want the space. Reading a paper *out of*
Drive needs a device that can still reach it, so a paper whose only copy is in
Drive moves from a device that already holds the file.

Reading a paper out of Drive still needs the Google account that holds it, so run
the move on a device that can still reach it. On a device that never could, the
re-attach prompt says so and takes the file by hand.

Take a backup first if you want a belt as well as braces —
**My Files → ⋯ → Export All → Backup (.zip)** packs the PDF bytes themselves, so
it stands on its own whatever happens to any cloud.

### Images

Once the bucket is set up, **new images go into it** — pasted, dropped, picked,
drawn, or brought in by an EPUB. If the bucket turns an upload away (a CORS policy
missing, a read-only token, a full bucket) the image goes to Supabase instead, so a
misconfigured bucket never costs you a picture.

**Your notes do not change.** Every image keeps the address it always had — the
Supabase URL in the note's markdown is an identifier, not a download link, and has
been since the images bucket went private. The bucket stores each image under a key
built from that identifier (`recall-images/<your project>/<the same path>`), and
Recall decides per image, just before it loads, which storage holds it. Nothing in
any deck is rewritten, the offline copy of each image stays where it was, and a
backup, an export or a broken-image scan finds every image wherever it lives.

**Moving the ones already in Supabase** is two separate steps in
**☰ → Cloud bucket → Images**:

1. **Move images to the bucket** copies every image that is only in Supabase, and
   checks each one in the bucket. It deletes nothing, anywhere, and can be run as
   often as you like.
2. **Remove the Supabase copies** is what frees the Supabase space, and it asks you
   to type DELETE first. At the moment it runs, it reads both storages again and
   deletes only the images the bucket holds **at the same size** — and only ones you
   were shown and confirmed. It keeps this device's offline copies.

Before step 2, take a backup, and open Recall once on each of your other devices so
they are on this version: an older version only knows how to load images from
Supabase, so an image whose Supabase copy is gone shows as broken there until it
updates. Nothing is lost either way — the bytes are in your bucket.

Images you delete from a note are removed from Supabase as before, but a copy in the
bucket is kept, because another deck — or an undo — may still point at it.

### What happens when the bucket is not reachable

The same thing that happens when Supabase is not: the device copy serves, and
nothing is lost.

| | |
|---|---|
| Never set up | Papers import and open, kept on that device only. You are told so at import, and each one uploads by itself at the first sync after a bucket is added. |
| Set up on another device | Sign in: the keys arrive at the next sync, or the first time a paper is opened. |
| The CORS policy is missing, or allows reads only | **Save and test** fails and names the policy — it tries a real upload, not just a listing. An upload that fails later says the same, and is retried at later syncs. |
| The keys are wrong, or read-only | **Save and test** fails with the bucket's own refusal code. Uploads are not retried in a loop — four more attempts do not fix a credential. |
| Served over plain http | The panel says so. Papers stay on the device until it is https. |
| Offline | Device copy, as always. |
| You deleted the object by hand | Device copy, and failing that the re-attach prompt. The bucket is the authority; the app will not fight you over it. |
| The bucket is full | The upload fails and says so. **☰ → Cloud bucket** shows what Recall is using; your provider's dashboard has the allowance. |
| An image, and the bucket is not set up or refuses it | It goes to Supabase, as before. Moving it across later is one button. |
| An image, offline | The offline copy shows it, whichever storage holds it. |

---

## More than one person on one project

One deployment can serve any number of accounts. Each signs in with their own email, and Row Level Security means each sees only their own decks, cards, notes, tombstones and images — verified by policy, not by app code.

Two shared things to be aware of:

- **Both Storage buckets are private.** `images` used to be world-readable — an image was embedded as a plain public URL in the markdown, and there was no signed-in context when a card was rendered on another device. It isn't any more: the app resolves a signed URL at render time and falls back to the canonical URL, which its own service worker answers from cache, when it can't. Reads, writes and deletes are all confined to each user's own uid-named folder, in `images` and in `documents` alike, so one person's papers and figures are not readable by another even with the URL.
- **The legacy `global` style row is readable by everyone.** It holds layout numbers only — fonts, sizes, spacing — never any deck content, and no account can write to it.

Everything else is per-account. To keep libraries fully separate, give each person their own Supabase project instead.

---

## Browser extensions — bringing web pages in

One Chrome / Edge / Brave extension, **Recall Web Clipper** ([`recall-clipper/`](recall-clipper/README.md)), brings web pages into Recall, and the app hands it out itself: **☰ → Extensions** shows its card with a **Download .zip** button and the install steps (unzip → `chrome://extensions` → Developer mode → **Load unpacked**). Nobody has to send anyone a source folder.

Its toolbar popup offers three things to do with the page you are on:

| Action | Shortcut | What it does |
|---|---|---|
| **Clean this page** | Alt+Shift+C | Cleans the page in place. **Auto** marks ads, popups, cookie banners, sticky bars, share buttons, comments and related links; **Manual** marks each block you click, blurred and red. Apply removes them, everything can be undone, a site's removals can be remembered, and the cleaned page goes straight on to **Save as PDF** or **Copy as Markdown** |
| **Copy as Markdown** | Alt+Shift+M | Pick any part of a page and copy it as Markdown for a file's Notes |
| **Save as PDF** | Alt+Shift+P | The page as a PDF with selectable text. **Smart pages** (the default) cut the page before headings and between paragraphs — never through a picture, table or code — into pages of about one A4 page each (or one screen, two A4 pages, or a length you set); the cuts are shown on the page over shaded pages, to drag, add or remove (with undo) before saving, and each page is trimmed to exactly where its content ends. The PDF is kept light to open: pictures — from any site — are re-encoded at the size they print, shadows and blur effects are left out, text in a variable web font is printed in the page's fallback font, and bookmarks come without a tagged PDF. One long page and paper pages are still there, with margins, image quality, scale, headers and footers, bookmarks and presets under **More options**. The page's title, address, site and date are written into the PDF, so **My Files → Import** names the file after the page and opens its Notes with a link back |

A second, smaller extension, **Recall Drag to Canvas** ([`recall-canvas-drag/`](recall-canvas-drag/README.md)), is handed out the same way. It puts a **⠿** grip on any part of any web page: hold **Alt** over the page and the part under the pointer is outlined with its grip above it (**Alt+↑ / ↓** widens or narrows it), then drag the grip onto a Canvas page in Recall. It lands as Blocks, with headings, lists, tables, code, maths and pictures kept, and the pictures it carried in are saved with the reader's own (`src/documents/web-clip-drop.js`, through `copyWebImages`). With **Shift** held at the drop, it lands as a picture of the part exactly as it looked. It runs on every page so a drag can start anywhere, does nothing until Alt is held (or **Alt+Shift+D**), and never runs on Recall itself.

Smart pages matter for reading: a single page hundreds of inches tall is more than one canvas can draw sharp, so any PDF reader — Recall included — draws it soft and sharpens what is on screen. Recall now does that in bands drawn ahead of the scroll (see `src/documents/pdf-view.js`, "Bands for tall pages"), but pages of a sensible length are simply cheaper everywhere.

How a download works: there is no build step, so nothing prebuilt is committed. The deploy publishes the folders as they are, `src/extensions/catalog.js` lists each one's files (generated by `node tools/extension-catalog.mjs`; `tools/check.mjs` fails while it is stale), and the app fetches those files and zips them in the browser with its own zip writer. Change anything in the extension's folder → re-run `node tools/extension-catalog.mjs` and bump the `version` in its `manifest.json`. A self-host serves the same downloads with nothing to configure.

## Notes for self-hosters

**If you edit the files, three things will bite you:**

- **Every shipped change needs a new version, and the deploy writes it — never type one.** It appears as the placeholder `__BUILD__` in `styles.css?v=…` and `src/main.js?v=…` in `index.html`, in `CACHE_NAME` in `sw.js`, in `BUILD_STAMP` in `src/core/build.js` (plus `BUILD_TIME`, the commit's timestamp), and **on every relative import in `src/`** — `from "./core/build.js?v=__BUILD__"`. `.github/workflows/deploy.yml` substitutes the deploying commit's short SHA into all of them and publishes the result to Pages; nothing is committed back, so the version in the deployed files is exactly the commit that produced them.

  The import stamps are not decoration. Without one, a module's URL is identical across releases, so a cache-first service worker (or the browser's own HTTP cache) can hand the *current* release's `main.js` the *previous* release's copy of a dependency. The deploy refuses to publish an unstamped relative import for that reason, and `tools/module-symbols.mjs` catches it before you push.

  This used to be a hand-edited `YYYYMMDD-NN` stamp, and the reason it isn't any more is that versioned assets are cached first and never revalidated. That makes a release load instantly, and makes a *forgotten* bump invisible: existing installs keep being served the bundle they already have, indefinitely. It happened twice in this repo's history, and you cannot catch it locally — on `localhost` the app deliberately unregisters its service worker and deletes every `recall-*` cache, so a version-less deploy always looks correct while you're building it and only ever breaks for other people. A commit SHA cannot be forgotten, because it changes on every commit whether you think about it or not.

  **If you deploy somewhere other than GitHub Pages** (Netlify, Vercel, a plain server), your build step must do the same substitution or every asset ships as `?v=__BUILD__` and stays frozen at that one version forever. The whole of it is:

  ```sh
  sha=$(git rev-parse --short=7 HEAD)
  sed -i "s/__BUILD__/$sha/g" index.html sw.js $(find src -name '*.js')
  sed -i "s|__BUILD_TIME__|$(git show -s --format=%cI HEAD)|g" src/core/build.js
  ```

  An unsubstituted checkout is not broken, just unversioned: App Info reports it as a development build and skips the update check rather than comparing a placeholder against a real commit.

- **Vendored libraries carry their version in the path**, not in a `?v=` stamp — `vendor/katex-0.16.11/katex.min.js`. That makes each URL immutable, which is what lets `sw.js` keep them in `recall-vendor-v1`, a cache the release sweep spares, and never re-download them. Never add `?v=__BUILD__` to a `vendor/` URL; the deploy refuses it. To change a version, edit the manifest in `tools/vendor-sync.mjs` and run it — it downloads, rewrites `vendor/lock.json`, and regenerates `VENDOR_ASSETS` in `sw.js`. `node tools/vendor-sync.mjs --check` verifies the hashes and runs as part of `check.mjs`.

  `@supabase/supabase-js` is pinned to an exact version for a reason worth keeping in mind: it is served cache-first and never revalidated, so back when it was a floating CDN `@2` it froze whatever jsDelivr happened to resolve on the day each user's cache was populated, leaving different people running different auth clients from identical code.

- **The remaining CDN libraries are pinned too**, in `LIB_URLS` (`src/core/lib-loader.js`) and `CDN_ASSETS` (`sw.js`), and the two lists must stay byte-identical — the cache is keyed by exact URL, so a mismatch precaches a file nothing asks for and sends the real request to a network that may not be there. They live in `recall-cdn-v1`, which a release also spares.

- **Nothing on the boot path may be a third-party request.** `index.html` must not carry a blocking `<script src="https://…">` or `<link rel="stylesheet" href="https://…">`. Both `tools/precache-check.mjs` and the deploy workflow refuse one, because the failure it causes — a blank page whenever that origin is slow, blocked or filtered — is invisible to every other check here.

- **A zero-row write is not an error.** PostgREST reports an `UPDATE` that matched nothing as a success, which under Row Level Security is also what "this row isn't yours" looks like. Writers that care use `.select("id")` and check what came back; if you add one, do the same.

**Backups.** The library lives in two places, and neither is a backup of the other on its own:

- Supabase gives you database backups on paid plans; on the free tier, use **My Files → ⋯ → Back up library (.recall)** for a full copy of everything: every file and note, the images as real files, **the PDFs themselves**, highlights, ink and blocks, the folder tree (including folders that hold no decks yet), where you had got to in each note, and your settings. The file stands on its own — nothing in it depends on your Supabase project still being reachable. A panel shows every step as it happens — each deck, image and paper, with sizes and a running log — and the file is read back and checked against its own index before it is saved.
- That same file restores through **My Files → ⋯ → Restore backup** (older `.zip` and `.json` backups still restore too). Restore is *additive* — it merges, never wipes. It checks every file against the size and SHA-256 the package's `manifest.json` recorded (and every zip member against its CRC) and says what is missing or damaged before writing anything; it merges a deck's highlights, bookmark and note categories key by key rather than taking one side whole, so a *partial* loss is repairable; it restores your settings only if you tick the box; and it reports only what actually reached the disk.
- **Any part of the library backs up the same way**: one file (its **Export → Back up or share**), one folder and everything under it (the folder's **⋯ → Back up this folder…**), or any files and folders you tick (**Export → Back up or share** on the bulk bar). A short dialog first asks who it is for — **me** (keeps study progress) or **someone else** (leaves it out) — and whether to include the PDFs, the pictures, the web pictures (below) and the offline viewer, and whether to save it as `.zip` rather than `.recall` (the same bytes; Restore and Import take either).
- **Every backup opens without Recall.** Unzip it and open **`index.html`** in any browser: an offline viewer lists the folders and files, searches their titles, Notes and Cards, and shows each file's Notes (math, code, diagrams, clozes, highlights and their notes, a contents list), Cards (a list, or Study one at a time), PDFs (in the browser's own PDF reader, with their highlights listed page by page) and Canvas pages (paper, pen, shapes, connectors, Blocks and pictures), two at a time side by side, light or dark. It reads only files next to it — every picture and PDF comes out of the backup — so it needs no network, no server and no account, and it is read-only. The data is JavaScript (`viewer/library.js`, `viewer/files/0001.js` …) rather than JSON because a page opened from disk may load scripts beside it but may not `fetch()` them. The Notes and Cards are rendered by the app's own Markdown pipeline when the backup is made, so they look as they do in Recall. The automatic safety backup taken before a restore leaves the viewer out.
- **Pictures from other websites are downloaded, not just linked.** A picture a note shows by another site's address is fetched into the backup like your own; a site that refuses a cross-site download (most do) is asked through **wsrv.nl**, the same free public image proxy a web-page import already uses, which sees the picture's address and nothing else. Untick **Download pictures from other websites too** in the dialog to keep those as links. **Save web pictures into this file** — on a file's Export menu, a folder's ⋯ and the bulk bar, and as **Also save those web pictures into my files** in the dialog — goes further: each picture is copied into your own storage (the `images` bucket, or your S3 bucket) and the file is rewritten to show the copy, so it no longer depends on the site at all. A picture that cannot be fetched keeps its link and is counted.
- **Sharing files with someone else** uses the same format: select files in My Files → **Export → Back up or share** and choose **Someone else** (or a file's own Export menu). The recipient opens the file with **Import**, by dropping it on the app, by opening it with the installed app, or through their phone's share sheet. Their copy gets deck and card ids of its own (so it syncs into *their* account), its papers and pictures are uploaded to *their* storage, and `[[links]]` between the shared decks are pointed at their copies. Your storage paths are always left out, and your study progress too when the dialog says it is for **someone else**. Importing the same package again offers **Update mine** — new and changed cards come in, the recipient's own cards and progress are kept — or **Add as a copy**.
- **One thing a reader does can ask another site: a word the dictionary does not have.** Looking a word up reads the app's own files. Only if the word is not in them does the browser ask `api.dictionaryapi.dev`, a free service with no key, sending that word and nothing else. To turn it off, set `ONLINE_DICTIONARY` in `src/dictionary/lookup.js` to `""`.
- **A Markdown export is a folder, pictures included.** Notes ⇓ → Markdown, Cards ⇓ → Markdown and My Files → Export → Markdown each download one `.zip` holding a folder: the `.md` file and an `assets/` folder beside it with every picture the text shows — your own, ones still waiting to upload, ones from other websites (fetched the way a backup fetches them), and the crops of a PDF or Canvas page you placed with **Copy location**, saved as pictures. The links in the `.md` point at `assets/…`, so the folder opens with its pictures in Obsidian, VS Code or any Markdown viewer. The layout is the same with no pictures — `assets/` is simply empty. A picture that cannot be fetched keeps its link, and the status line says how many. Crops are drawn only for the file that is open; exported from My Files while another file is open, they stay as Recall's own `pdfref:` links. Written by `src/export/markdown-assets.js`.
- The ⋯ menu and **Storage & Data** both show when you last took one. Nothing is scheduled and nothing downloads on its own — a backup is still something you decide to do.
- **The images are inside the zip**, not linked from it: every picture a deck references is packed into `assets/`, with `assets/index.json` mapping each original URL to its file. So the archive works for someone who has no access to your Supabase project at all — restoring it copies those files onto their device and, if they have their own project, uploads them there on the next sync. Images already belonging to the project the restoring device is configured against keep their URLs (nothing is duplicated); they are just seeded into the offline cache. Older archives with no `assets/` folder still restore exactly as before.
- **The archive mirrors your library**, so it's browsable outside the app and restores back into the same shape:

  ```
  index.html                                 the offline viewer — open it after extracting
  viewer/recall-viewer.js, recall-viewer.css its script and look (written by src/backup/viewer-shell.js)
  viewer/recall-content.css, viewer/katex/   Recall's rendered-notes styles, and KaTeX when there is math
  viewer/library.js, viewer/files/0001.js    the library list, and one page of data per file
  manifest.json                              every deck, folder and image, with sizes and SHA-256
  decks/Science/Cell Biology/Mitosis-a1.json one file per deck, inside its folder path
  assets/Mitosis--a1/0001-spindle.webp       that deck's images, named like its Storage folder
  assets/index.json                          image reference → packed file
  documents/Mitosis--a1/paper.pdf            its PDFs and Canvas pages, byte for byte
  documents/index.json                       which PDF belongs to which deck, and its hash
  library.json, settings.json                a whole-library backup only
  README.txt                                 what all of this is, for whoever unzips it
  ```

  Restoring puts decks back into those folders and files each restored image into this device's own `decks/{slug}--{id}` Storage folder. **A hand-made zip works too**: drop deck `.json` files into folders of your own naming and restore reads the folder path as the deck's folder (a deck that carries its own category keeps it). Files at the root land in *Uncategorized*, and `__MACOSX/`, `.DS_Store` and non-deck JSON are ignored. The restore preview names the folder each deck will land in before anything is written.

**Starting over.** Use **☰ → Storage & Data** in the app. It shows what the account is holding — decks, cards and delete records in the database, every file in the `images` bucket (grouped by folder, with the unused ones singled out), and what this device keeps locally — and empties any of it: unused images, all images, all cloud decks and cards, this device's copy, or everything at once. Nothing is dropped: tables, columns, indexes, RLS policies, buckets and your account all survive, so the app keeps working and simply starts from empty.

**Putting an image back.** The same panel reports the opposite of an unused image: a **Missing** count, naming files your decks still point at that are no longer in the bucket, so the picture is gone wherever that deck is read. **Restore missing images** puts back every one this device still holds a copy of — the device that uploaded a picture, and any device that has displayed it, keeps its bytes in the offline image cache — re-uploading to the same path, so every note pointing at it is fixed at once with no edit to any markdown. Ones this device has no copy of are left alone and counted, and **My Decks → ⋯ → Check for broken images** says which decks those are in.

Do the storage half here rather than in SQL — Supabase blocks it outright (`ERROR: 42501: Direct deletion from storage tables is not allowed. Use the Storage API instead.`), because rows deleted that way would leave the files themselves orphaned. The panel goes through the Storage API, so the files actually go. Take a backup first (**My Decks → ⋯ → Back up library (.recall)**) — none of it is undoable, and a cloud wipe propagates: every device that had synced those decks drops its copy on its next sync.

**Storage limits.** The free tier's 500 MB database is far more than text decks will ever need; the 1 GB storage quota used to be the one to watch — and **PDF decks were what actually spent it**, since a paper is stored whole and unmodified where a figure is a downscaled WebP. That is why **PDFs are no longer stored in Supabase at all**: they go to an S3-compatible bucket you supply instead (see [Cloud bucket — papers and images in your own S3 bucket](#cloud-bucket--papers-and-images-in-your-own-s3-bucket) below), which is 10 GB rather than 1 GB on Cloudflare R2's free tier, needs no sign-in, and gives the space straight back when you delete one. New images go to that bucket too once it is set up, and **☰ → Cloud bucket** moves the ones already in Supabase across, and — separately, when you ask — frees their Supabase copies. **☰ → Storage & Data** has a Documents section listing every stored PDF biggest-first, with an **Offload** on each — which now says first whether that paper is safely in your bucket — that deletes the cloud copy and keeps the highlights, the notes, the cards and the copy on this device, which makes "finish a paper, download it, offload it" a two-tap loop. If you paste a lot of images, every upload stops at a dialog first: pick a compression level (Original / High / Balanced / Small / Tiny, or your own quality and longest side), see each file's real before and after size, then confirm. **Balanced** — 1600 px, WebP at 82% — is the default and is what every image already in your notes was uploaded at, so typical screenshots land well under 100 KB. A bulk pick, a multi-file drop and a whole EPUB import each ask once, for all of their images together. Animated images — GIF, and the animated WebP, PNG (APNG) and AVIF files most GIF sites actually serve — and SVGs are passed through untouched to keep them animated/vector; an animation copied off a web page is fetched back from its original, since the clipboard only carries a still of it.

**Device storage.** Decks are also kept in `localStorage`, which browsers cap at roughly 5–10 MB per origin. Large libraries can hit it; the app then warns and stops auto-saving rather than corrupting anything. Images never go there — only their URLs do.

---

## Reference — what the SQL creates

| Table | Holds | Notable columns |
|---|---|---|
| `decks` | One row per file (the app's **file**; `deck` in the code) | `category` — a `/`-delimited folder path · `notes` — the deck's markdown study notes · `meta` — JSON bag for Quick Notes subjects and note anchors · `last_device` — the device that wrote it last |
| `cards` | One row per card | `position` — order within the file · `status` — known/review/NULL · `category` — Quick Notes subject label · `updated_at` — drives the **per-card** sync merge |
| `deleted_decks` | Delete tombstones | Never pruned automatically, so a deletion outlives any device still holding a stale copy |
| `app_style_settings` | Layout and typography, one row per user | Keyed on the user's auth uid, plus a legacy shared `global` row used as a fallback |
| `app_storage_settings` | The keys to your PDF bucket, one row per user | `s3_config` — endpoint, bucket, region, key ID and secret, or NULL once you press **Forget** · `updated_at` — written by the device and compared, so it has no trigger. See [Cloud bucket](#cloud-bucket--papers-and-images-in-your-own-s3-bucket) |
| `reading_stats` | Reading progress and active time, one row per device | `device_id` — the app's random id for one browser · `stats` — that device's time per day, per file and per part, and how far through each file's Notes and PDFs it got · `updated_at` — written by the device. Every device reads all the rows and adds them up |
| `library_folders` | The folders in My Files, one row per user | `folders` — `{ path: { at, deleted } }`, merged path by path on every sync so an empty folder reaches every device · `updated_at` — written by the device |
| `app_callout_types` | The callouts you made from the / menu, one row per user | `types` — `{ id, label, icon, color, updatedAt }`, merged callout by callout with the newer `updatedAt` winning |
| `reading_sessions` | The reading log: one row per stretch of reading on one chapter, in one mode, on one device | `id` — made by the app, so a retry never counts twice · `mode` — `hand` or `teleprompter` · `active_ms`, `units` — time, and words (Notes) or pages (PDF) read · `pos_from`/`pos_to` — where in the part · `chapter_key`, `chapter_title`, `chapter_sig` — the chapter then, with a fingerprint of its first words so a renamed heading keeps its time · `local_day` — the reader's own day · `legacy` — moved out of a file's old log · a trigger keeps an older copy of a row from replacing a newer one |
| `reading_chapter_aliases` | "The chapter logged as X is now Y" | `source` — `auto` (a renamed heading matched by its first words) or `manual` (moved in the Reading log sheet). A trigger stops an automatic match from overriding a manual one |
| `reading_log_resets` | **Reset log…**, one row per file and part | `reset_at` — rows of that part that ended earlier are no longer counted, even ones a device uploads later. A trigger keeps the latest reset |

**Reading log views**, each `security_invoker`, so Row Level Security applies to them as it does to the tables:

| View | One row per | Use |
|---|---|---|
| `reading_sessions_counted` | session that still counts (after resets, with aliases applied) | The base of the others |
| `reading_chapter_totals` | file, part and chapter | Time by hand and with the teleprompter, words or pages, first and last read, when it was finished. This is what the Reading log sheet reads |
| `reading_file_pace` | file and part | Pace by hand and with the teleprompter (`hand_ms_per_unit`) |
| `reading_daily` | day and file | Minutes, words and pages per day, with the file's title |

Example questions to ask in the SQL Editor (minutes per day, hours per file, slowest chapters, hour of day) are at the end of section 4f.

Plus six indexes (`decks (user_id, updated_at DESC)`, `decks (user_id, last_accessed_at DESC)`, `cards (deck_id, position)`, `deleted_decks (user_id)`, `reading_sessions (user_id, deck_id, part_key, ended_at)`, `reading_sessions (user_id, local_day)`), per-user RLS policies on every table, `decks` added to the Realtime publication, and two **private** Storage buckets — `images` and `documents` — with three policies each: upload, delete *and read* all confined to the user's own uid-named folder.

`images` was public-read until native PDF documents landed, because a rendered `![](url)` carried no signed-in context to authenticate with. The app now signs each URL at render time from the session it already has (`src/cloud/storage-urls.js`), so read can be scoped exactly like write is. **The URLs in your notes did not change** — the bucket was not recreated, renamed or migrated, one `UPDATE` flipped its `public` flag and one policy swap replaced open read with owner-scoped read. That canonical `…/object/public/images/{uid}/…` string is now an *identifier* rather than a fetchable address: it is still what the markdown holds, still what the offline image cache is keyed by, and still what a delete resolves a path from.

Inside that per-user folder, uploads are filed by where they came from, so a bucket holding thousands of figures is still readable and one source's images can be cleared out as a unit:

| Path | Source |
| --- | --- |
| `{uid}/books/{book-slug}--{importId}/{NNNN}-{figure}.webp` | EPUB import — one folder per import **run**, keeping the book's own image filenames |
| `{uid}/decks/{deck-slug}--{localDeckId}/{ts}-{rand}.webp` | Image pasted or dropped into a deck's notes |
| `{uid}/unfiled/{ts}-{rand}.webp` | No owning deck yet (pasted before the deck's first save) |
| `{uid}/pdfs/{paper-slug}--{importId}/{name}.pdf` | PDF imports made **before** PDFs left Supabase — in the separate `documents` bucket, one folder per paper. Read-only now; new papers go to your own S3 bucket |

The `--{id}` suffix is what makes each folder unique: two imports of the same book, or two decks sharing a title, never share a folder. Because the id comes last, renaming a deck starts a new folder but every folder for that deck is still findable by its `localDeckId`. Only the RLS-checked first segment has to be the auth uid, so this nesting needs no policy change, and images already stored flat at `{uid}/{ts}-{rand}.ext` stay readable and deletable.

Two deliberate omissions, both explained in comments in the file: there is **no `updated_at` trigger** on `decks` or `cards` (the app writes an epoch sentinel during a push so an interrupted sync is retriable, and a trigger would overwrite it), and `cards` carries **no `user_id`** (ownership derives from the parent deck, so a deck can't leave its cards behind).

---

## Reference — files in this repo

| File | Role |
|---|---|
| `index.html` | The whole UI, the pre-JavaScript boot placeholder, the vendored `<script>` tags, and the `<link>`s for everything below |
| `src/` | All application logic, as ES modules — 204 files. `src/main.js` is the entry point the page loads and holds no logic of its own; everything else is imported from it |
| `styles/` | All styling, including the 10 themes — 54 files, **loaded in numeric order** |
| `vendor/` | Third-party libraries the first render needs, served same-origin so the app boots with no network. Generated by `tools/vendor-sync.mjs`; do not hand-edit |
| `dictionary/` | The dictionary behind **Look up**, as text in files that end in `.js` (they are read, never run: some networks refuse the compressed files they used to be; see `tools/dictionary-files.mjs`). `en-2/`: WordNet 3.1 meanings and CMUdict pronunciations (41 files, 5.4 MB as sent), generated by `tools/build-dictionary.mjs`. `hi-3/`: Hindi for about 101,500 words and phrases (41 files, 2.3 MB as sent), 93,000 of them with a formal word, from `@langle/en-hi` (CC BY-SA 4.0), FreeDict's English–Hindi dictionary (GPL) and the lists in `tools/hindi-written/`, generated by `tools/build-hindi.mjs`, with formal words told from everyday ones by `tools/hindi-register.mjs`. Do not hand-edit either: to put a Hindi word right, change its line in `tools/hindi-written/` and rebuild (the `README.md` there says how). Their licences are in `dictionary/LICENSE.txt` and `dictionary/GPL-3.txt` and have to stay beside them |
| `sw.js` | Service worker — app-shell precache (per release), vendor + CDN + image + dictionary caches (across releases) |
| `manifest.webmanifest`, `icons/` | PWA install metadata and icons |
| `recall-clipper/` | Recall Web Clipper, the browser extension, downloadable from **☰ → Extensions** — see [Browser extensions](#browser-extensions--bringing-web-pages-in) |
| `recall-canvas-drag/` | Recall Drag to Canvas, the extension that drags any part of a web page onto the Canvas, downloadable from **☰ → Extensions** too |
| **`supabase_setup.sql`** | **The only SQL file. Run it once; re-run it to upgrade** |
| **`NOMENCLATURE.md`** | **What things are called** — a *file* and its four parts (Cards, Notes, PDFs, Canvas), and the name each one has in the database and the code |
| `tools/` | Development checks — not served, not needed to run the app.
 `tools/note-shapes.mjs` is the shared corpus of note and edit shapes the two splitter checks are both driven against |

### Checking a change

```sh
node tools/check.mjs           # everything except the release cycle
node tools/check.mjs --quick   # static checks only, no browser (~30s)
node tools/check.mjs --full    # ...and drive a real install / offline / update
node tools/check.mjs --list    # the names, for --only
node tools/check.mjs --only highlight
node tools/check.mjs --part 2/4  # one of four parts, which is how CI runs them
```

**This also runs in CI**, on every push and every pull request
(`.github/workflows/check.yml`). It did not use to, and that is most of why the
suite was in the state it was: css-parity spent months red with nobody reading
it, and twelve checks reported success having never started a browser.

Three things a check must now do, none of which it had to before:

- **end with a tally** — `47 checks · 0 failed`. No tally is a failure, whatever
  the exit code says, because "printed no tally" is what BOTH silent failures
  look like from outside: a check that skipped, and a check that died half way
  through with its remaining assertions unrun.
- **assert something** — a tally of zero fails too.
- **not skip.** `SKIP_BUDGET` is pinned at 0. A check that cannot run on this
  machine is a red line with its name on it, not an `ok`. The browser comes
  from `tools/browser.mjs`, which speaks the DevTools protocol directly and
  needs nothing installed.

One finding is pinned rather than fixed, in `tools/check.mjs` with the
evidence written out: `PORT_SYNC_EXPECTED_DRIFT` (two pre-existing clipper
drifts). A pinned number has to be changed deliberately, in a diff a reviewer
can see. (Two other pins are gone, because the bugs behind them are fixed: a
mouse drag on a card's words that the card swipe took over, and an export that
lost every card after one that left a code fence open.) One selection case is
let through by NAME rather than by count, `SELECTION_KNOWN_ON_SOME_MACHINES`:
it fails on the CI runner and nowhere it could be reproduced, prints a trace of
what it saw when it does, and any other selection failure still fails.

50 checks, each answering a different question, and none of them
subsuming another:

| Check | Question |
|---|---|
| `split-parity` | Is any symbol the pre-split build had now nowhere in the tree, and does any name belong to two modules at once? (It used to diff every function BODY too. That stopped being a test the moment the move finished and the app carried on being developed — a changed body means somebody edited a function — and keeping it quiet cost a paragraph of prose per commit) |
| `probe-source` | Do the probes these checks send into a page still say what they were written to say? Half of them are template literals, and a template literal EATS `\n`, `\b` and `\s` — one such escape once made a 57KB probe unparseable and silently took all seventy-one of `highlight-check`'s cases with it |
| `browser` | Does `tools/browser.mjs` — the DevTools-protocol browser every check below reaches Chrome through — actually drive one? Twenty-six assertions over every wrapped method, each written so a stub returning `undefined` fails |
| `import` | What does the app make of the text you give it? `parse-cards.js`, `mathml-to-tex.js` and `code-language.js`, driven in plain Node against `tools/adversarial-corpus.mjs` — the list of inputs this app has actually been broken by, from a NUL between every letter of a title to a fence marker inside a sentence |
| `export` | ...and the same question backwards: export a deck, import the file back, is it the same deck? A card may contain a standalone `---`, which is also the separator the format puts between its two sides, so the escape and the unescape live in different modules and nothing compared them. Also the zip, read back through the app's own reader |
| `s3-store` | Does a paper still come back now that it lives in your bucket — and does the move out of Drive and Supabase finish? A moved paper must never be offered again; an old copy is deleted only once the bucket copy is checked, the cloud's copy of the deck carries the hash every device needs, and no other deck still relies on it |
| `s3-images` | Do images reach your bucket and come back out of it without a note changing? The identifier-to-key mapping and the service worker's rebuild of it, where a new image goes when the bucket refuses, which storage an image is loaded from, and a clean-up that deletes a Supabase copy only when the bucket holds it at the same size |
| `reading-stats` | Is reading progress right, and is your time counted once? Words before a point in a note, which chapter a page is in and how many are done, a reading speed that learns from you and ignores skimming, and one `reading_stats` row per device that every device adds up the same way — with a project that has no such table carrying on as "this device only" |
| `theme` | Do the ten themes and the sixty-five style settings still agree with each other? Every theme defines every colour its siblings do, every setting has a default that is in range and appears in exactly one Style panel group, no two settings write the same CSS variable, and `isDarkThemeActive` answers correctly for every theme, both aliases, an unknown theme and no document at all |
| `library` | A folder IS a deck's category — a `/`-delimited path — so every folder operation is string arithmetic in one leaf module. Every spelling normalises the same way, a rename moves everything nested under it and nothing that merely shares a prefix, and "Mathematics" is not inside "Math" |
| `web-search` | Is a web search for what you asked? With **Search prefix** (☰ → App) empty, the address the magnifier opens is exactly the words selected; set, the prefix comes first with one space, survives a selection too long to send whole, and is used by the next search even when it was set in another tab |
| `scanner-audit` | Does the identifier scanner the next check relies on actually *see* every reference? |
| `module-symbols` | Does every cross-module reference resolve — imported, exported, not assigned, no dead-zone read across a cycle? |
| `css-parity` | Do `styles/*.css` still reassemble to the original stylesheet byte for byte? |
| `port-sync` | Do the browser extension's copied functions still match the app's? |
| `ext-catalog` | Does `src/extensions/catalog.js` — what each ☰ → Extensions download zips up — list exactly the files in each extension's folder, and its manifest's version? |
| `extensions` | Without a browser: does the extension's manifest name only files that exist, does the PDF metadata writer append a well-formed incremental update, does the page-height trimmer give each page its own height (read back with pdf.js), and do the PDF options give the right paper, margins, scale, page lengths and file names? |
| `ext-store` | Does ☰ → Extensions open, show the two extensions (Recall Web Clipper and Recall Drag to Canvas), and download each as a zip holding exactly its catalog files byte for byte — and does Chrome load that zip, unzipped, as an extension? |
| `ext-browser` | Does Recall Web Clipper work, loaded unpacked in Chromium? Auto marks the clutter on a fixture page and none of the article, a marked block is blurred and red, Apply and Undo round-trip; smart pages cut a long page before its headings into pages no taller than asked, each trimmed to its content, and the on-page break editor removes and adds a cut; a continuous PDF is one page of the right width with selectable text and Recall's metadata, a paged one is A4 pages, the page is put back afterwards, and Recall imports the PDF under the page's title with a source link in its Notes |
| `readme-sql` | Does the SQL this README tells you to paste still match `supabase_setup.sql`? The README embeds the whole file and asserts in prose that the two are identical, which is not self-enforcing — they drifted, and the documented setup path handed out the old schema |
| `boot-check` | Does the app boot, and reach the same state as the pre-split build? |
| `behaviour` | Do rendering, math, clozes, card parsing and the text transforms still produce identical output? (150 probes) |
| `sync` | Do the merge primitives behave identically, **and** still refuse to lose data? (43 scenarios + 25 invariants + 11 storage round-trips + 12 concurrency/batching checks) |
| `document-sync` | Do a paper's highlights and the notes written on them actually reach the other device — and stop claiming a conflict every time? Two simulated devices and one in-memory cloud row, driven through the real merge in the order the reconcile calls it: both devices annotating without pulling first, a note written on each for a different highlight, two notes on the *same* highlight settled by their own stamps (and kept side by side when nothing can settle them), a recolour on one device against a note on the other, a deletion that has to stay deleted and take its note with it, a genuinely different notes body that must *still* raise a conflict, a stranded conflict stash folded back in, and convergence — run the round twice and the second must change nothing. Pure Node: the merge is string-and-object work by design, so this needs neither a browser nor the `pre-modular` tag. It also asks whether the deck those annotations live on ever gets **saved**: a paper is the one deck shape that is empty by every other measure — no cards, and a body that is empty because the PDF *is* the document — so a save predicate spelled out twice can disagree about it, and one did. The navigation flush restated it and dropped the last 400ms of highlighting on every PDF deck |
| `text-sanitize` | Can a character that came out of a PDF still stop a whole deck from reaching the cloud? One book would not sync — "unsupported Unicode escape sequence", which is Postgres 22P05 — because pdf.js decodes a document string written as UTF-16BE with no BOM byte-by-byte, putting a U+0000 between every letter of the deck's own title. Invisible in the library, invisible in the report, and fatal to the entire push, since PostgREST parses the whole request body as JSON. So the assertions are about the JSON *body*, not about JavaScript strings: no `\u0000` escape and no half of a surrogate pair without its other half, over a deck's title, notes, cards and the whole `meta` bag including its keys. The harder half is the repair rather than the strip — sanitizing only what goes on the wire uploads the book and leaves this device holding text the cloud does not have, and `normalizeSyncText` does not touch NUL, so every card would read as edited on every sync forever; that failure is asserted too, so removing the local repair fails the check. Plus the things the strip must NOT do: keep newlines, tabs and the rest of C0 (Postgres accepts them, and `escapeXml` strips them for a different format's rules), keep valid emoji and CJK-extension pairs whole, return a clean 400-entry contents cache by reference rather than cloning it on every deck of every sync, and leave the four deliberate in-memory NUL join sentinels alone. Pure Node |
| `ink` | Does handwriting survive being stored, and does the pen refuse what it should? A stroke is quantised to an eighth of a point, delta-encoded, packed into base64url and simplified before it is stored — every one of those loses something on purpose, and what must not be lost is the handwriting. So: a round trip to within one quantisation step, a one-sample stroke still being a dot (a full stop in a margin note), a version this build does not know decoding to *nothing* rather than to a best guess, and seven shapes of corrupted string refused rather than half-read. Then the question a book's sync once turned on: an encoded page is checked in the JSON **body**, not as a JavaScript string, for a `\u0000` escape or half a surrogate pair — the format that ships handwriting into `meta` is a format that could do to a paper what pdf.js's UTF-16 decoding once did to a title. Plus a measured size ceiling, so the encoding cannot quietly regress into re-uploading a megabyte per sync. The other half is the straightener, which is nothing but thresholds, and where the assertions that matter are the REFUSALS: a written word, a scribble, a tick and — the one the size floor was actually moved for — a letter O, which fitted an ellipse at the first threshold tried. Turning somebody's handwriting into a circle is far worse than never offering, so a deliberate ring round one symbol in an equation is asserted as still snapping, on the other side of the same number. Pure Node: the wire format, the shape fitter and the prediction bound are all leaves, deliberately, so this needs neither a browser nor the `pre-modular` tag. Then the browser's own guess: `getPredictedEvents` hands the engine a few samples ahead of the nib, and drawing all of them is the reported "tail of the strokes staying unnecessarily" — the predictor carrying straight on through the end of a letter, round the corner at the bottom of an `n`, or inventing motion for a nib that has stopped. `src/render/ink-predict.js` decides how much of a guess is worth drawing (a two-frame horizon, a reach capped against the step the hand actually just made, and a turn it may not exceed), and it is asked here because nowhere else can ask: headless Chrome does not synthesise predicted events for a dispatched `PointerEvent`, so a browser check cannot reach that code at all. A pure function over numbers in model units is the only instrument there is |
| `handwriting` | Does the pen keep writing when the hand pauses, is the ink it leaves actually VISIBLE, and does a notebook keep what was written on it? `ink` above is pure Node and can ask whether a stroke survives being stored; it cannot ask whether the line follows the nib. So this drives a real stylus through Chrome over a real generated PDF. **A stroke held still for 750ms and then continued** — the straightener fires on a hold, and a hold is usually somebody thinking; once it had fired every later sample was discarded. **The low-latency pair coming off the page once the stroke is committed** — reading the dry canvas's bitmap proves the ink was PAINTED and cannot prove it is visible, and those came apart: `desynchronized` asks to be taken out of the normal compositing path, and on Chrome/Android that can be a hardware overlay plane that does not blend with what is under it, so a cleared but still-mounted wet canvas hid the committed ink. **The live layer being an ordinary composited canvas, not a `desynchronized` one** — read off the context's own attributes mid-stroke, because the same overlay plane has no alpha on Samsung/Android and turned the whole page black under an S Pen until the pen lifted, and headless Chrome never promotes a canvas so no pixel read can see it. **The 185th stroke costing what the 3rd did.** Then the notebook: a page added rewrites the document and not just the record of it, the pen writes on a page that did not exist a moment ago, and tearing one out renumbers every mark after the gap — quads included, since those are what a paint and a Go-to resolve against — while burying what was on the page itself. A markdown block dragged and resized in the page's own POINTS, with the y assertions spelled out because PDF y runs up the page and the screen's runs down. And the drawing colours, asked with the OS emulated to light and the app on a dark theme, which is the ordinary case and the one that made every SVG render black. Then the three the panel was rebuilt for. **A deck that already has a PDF being offered a notebook rather than a refusal** — two documents on one deck, with their own page counts, and a stroke made on one never appearing on the other, which is what one shared array of marks does the moment its `doc` field is not honoured. **Ink read off the canvas's own pixels across a theme change**: a stroke stores a pen token and the token resolves per theme, so this was never a storage fault — but a canvas is a bitmap, nothing cleared the resolved colour and nothing repainted, and "I wrote in white on a dark theme and it vanished on a light one" was exactly true. The paper under it is asked in the same breath, because a notebook page is a white PDF page and a near-white pen on one is invisible before any theme is switched at all. **And a picture on a page**: sized from its own aspect ratio rather than a paragraph's, dragged out by its grip, and coming back out of the store as a picture on the notebook's pages rather than as markdown. Then the four the panel was reported for a second time, which are all the same kind of fault — a control that exists and cannot be reached. **The pen's rail has a box on the page** on a deck with no PDF, where `.has-no-document` was hiding it while ✎ armed the pen and lit its own button: no colour, no nib, no eraser, no lasso, and no way for a mouse to draw at all. It is open on arrival and closing it is remembered. **Dark page is not offered** on paper that follows the theme, and `togglePdfInvert` refuses there as well, because a hidden button is not a removed mode. **A lasso selects, and offers what can be done with the selection** — all of which already worked and none of which anybody could get to. And **the grid is squared paper**, read off a scanline of the rendered page: enough rules to be paper at all, a minor rule that is really there, and a heavier one every fourth square, which is what stops A4 at 63% on a phone reading as a grey wash. Then the four this surface was reported SLOW for, and they are counts rather than clocks so they mean the same thing on a shared runner as on a desk. **A pen lift does not measure every page in the document** and **neither does a scroll**, counted through `HTMLElement.prototype.offsetTop`: the page-geometry table was rebuilt whenever it was more than a frame old, which is to say on essentially every call, and it is reached from the scroll pass, the page observer, the printed notes and the pen's rail at every stroke — so both of the gestures reported slow were measuring the whole paper several times a second. **Telling the app about a stroke does not cost a pass per page on screen**, counted as re-reads of `state.notes`: every rendered page used to ask `annotatedDocumentHighlights()` for itself, which is a sort of every record plus a parse of the whole note, about four times a second while somebody writes. And **a page built stroke by stroke is the page a full repaint would paint**, compared as two bitmaps off the same canvas — the pen lift now ADDS the committed stroke to the dry canvas instead of clearing it and painting every stroke on the page again, and a canvas missing a stroke looks exactly like a canvas that was never told about it, so nothing but a pixel compare can catch that. Plus the leak that stopped the pen dead: **a stroke whose pointerup never arrives** — the capture taken away mid-stroke — must not refuse every stroke after it, **nor the rail's stroke options**, because an unreleased pointer capture retargets every later event for that id, and a mouse is always id 1, which is why "I cannot draw anything" and "I cannot choose any stroke options" were one bug. Then the thing the pen could not do AT ALL. `inkTakesPointer` opened with `if (event.pointerType === "pen") return true;` and the press it started said `setInkPenDown(true)`, which is the flag the selection controller reads to stand down — so on a paper a stylus could draw and could do nothing else: no highlight, no cloze, no copy, no phrase lifted out into a note, every one of which that surface has had all along and only a finger or a mouse could reach. `src/format/ink-colors.js` says in as many words that this app's highlighter is the one that marks the words you SELECTED; the stylus had no way to select any. So the rail has a fourth tool, and these are the two halves of one drag asked separately, because they are two separate failures: **the ink that must not appear** and **the selection that must**, on the page the nib was actually on and carrying the words it covered. Then that the selection is one the HIGHLIGHTER can act on, through the same pair the pill resolves to — which is the whole argument for the mode and not a second assertion of the first. That both doors say which way it is set and the colours and the nibs fold away, since "a control that exists and cannot be reached" is what this panel has been reported for twice. That **a tap is still a tap** under the slop, or a highlight's own menu could never be opened with the pen again. That the pen still **draws** once it is armed back, because a mode is not a removal. And that a stylus **turned over still rubs out** while Text is armed, which the eraser's own tooltip has promised all along. Then the half of that mode nobody had asked about: which SURFACE it belongs to. The PDF tab and the Write tab are one `#documentStage` showing the deck's two documents, and they were one ink engine with one tool between them — so Text armed on the paper walked onto the notebook still armed, and the stylus swept a selection across blank paper and drew nothing, with the tool row shut and nothing on screen to say why. So: **Text on the paper does not follow the pen onto the notebook**, **the first stroke there is a stroke**, and **the paper still has Text armed when the reader goes back to it**. The eraser and the lasso deliberately do NOT come back across a tab switch — the same rule `inkPreferences()` keeps for a new session, and for the same reason. Alongside it, the way out: `setInkArmed(false)` reached past `setInkTool` to the engine, writing the engine's tool and leaving both the flag the selection controller reads and the class the cursor is drawn from still saying "this stylus selects", so the ink layer started a stroke and touch-selection started a drag over it from one contact — **shutting the rail takes the stylus all the way out of Text**, and **the pen draws again with the rail shut**. And one line about paper: a new notebook is made on **the paper this device last wrote on** rather than the built-in grid, so choosing ruled is a choice you make once instead of on every deck you ever start |
| `merged-notes` | When several decks are read as ONE document — a folder opened as one deck, or several ticked in My Decks and loaded together — does every deck get back exactly what it put in? The document is cut apart and written back into those decks on every autosave, so anything the split cannot place is deleted from a real deck 400ms later, with nothing on screen to say so. The half that is invisible until it bites: a deck's notes may END with the fenced highlight-notes block, and that block is *defined* to be last — join five annotated decks and four of them stop being findable, their notes printed as prose in the middle of the reading view. So the tails come off, the entries are unioned into one block, and each is placed back on its own deck. Ten note shapes (prose, annotated, a paper whose body is empty because the PDF is the document, the legacy `## Highlight Notes` form, a section marker quoted inside a code fence, two decks that minted the same `hn-` id, …), every ordered pair of them and all ten at once, plus placement, refusal when a marker is deleted, and convergence. Pure Node |
| `quick-notes` | Do pinned notes survive everything between the pin and the next sign-in? The real app and the real sync against a cloud held in memory: a stale "deleted" record for the file, signing out a second after pinning, signing out offline, a second device, a failed read, a note deleted and undone, a file whose id on the device changed. 23 of its first 38 checks failed on the code it was written against. Then the same for words: looked up from a real selection, saved with the meaning that was marked first and the sentence it was in, practised, mastered, deleted and undone, and the same on another device |
| `dictionary` | Is the dictionary all there, and does it answer for the words on a page? Reads every file in `dictionary/en-2/` and `dictionary/hi-3/` (each can be read, each word is in the file the app looks in, each irregular form leads somewhere, none is of a kind a network may refuse, and the places that name the edition agree), whether formal Hindi is told from everyday on a checked list of 148 words, whether enough words have formal Hindi (97% of the commoner ones, 85% of all single words, not counting those that only say what kind of thing it is) and the 345 ordinary words of `tools/hindi-known-words.txt` have the right one, whether each of the 126,000 words in them is saved with everything it means and reads back exactly, whether fixed words come out as they are said, in Hindi letters and in plain English, then what a selection is taken to mean, then the app's own lookup in a browser: kept after first use, working with no network, going on from where a download was cut off, saying why a file could not be had, and asking online only for a word it does not have, sending only that word. The online dictionary is played by the check, so what the real one answers is not covered |
| `words` | Does a looked-up word stay lit, get its Hindi, and turn up in the right file? In the real app: the word is lit while its card is open and dark however the card is closed, in Notes, a PDF and the Markdown editor; the card never covers it, on a computer, in a low window and on a phone; one press saves every meaning with its Hindi, a mark puts one first and comes off again, and a word saved with one meaning shows the rest with its card left as it is; words are read one at a time, a swipe apart, and deleting, Undo and Mastered leave the reader in place; one word met in two files is one word in both lists, through a rename, Undo, a second device and signing out; the drawer and the dotted lines are only the open file's; and each of the four exports is read back. Also on a network that refuses compressed files, one that refuses the dictionary (the card says so, and **Try again** works), and that the dictionary downloads by itself unless the device is saving data. How 🔊 sounds is not covered: the voices are the device's own |
| `backup` | Is the thing you pressed Backup for actually **in** the file? Nothing here had ever asked. Not one check drove a backup through to a restore, so every feature the app grew after the archive format was written reached it late, partially, or not at all — and the way you found out was needing the backup. The largest of them: a paper's HIGHLIGHTS were in the archive and the PDF they are coordinates into was not, so a restored paper pointed into a private bucket in the original owner's project — the exact failure `backup.js`'s own header says images were inlined to avoid. Worse on the SAME device, where the bytes were sitting on disk under a local id the restore replaced. Beside it: `manifest.json` was written and read by nothing, so empty folders were lost and a zip that had shed half its entries in transit restored the rest and reported success; the meta merge was `{ ...backup, ...local }`, so a PARTIAL loss (fifty of sixty highlights, a cleared bookmark) could not be repaired from a backup that still had them; and `applyRestore` printed "40 decks added" from a synchronous loop over writes that persist in the background. Half of this file is a real backup driven through to a real restore — a paper with highlights and the notes written on them, a deck three folders deep, an empty folder, a reading position, a damaged archive, a hand-made zip — and the other half is a **coverage floor**: it derives the deck-meta keys and IndexedDB databases the app actually writes, and fails on any that `src/backup/archive-format.js` has not classified as carried or deliberately not. So the next `meta.*` key added is a decision someone makes rather than a thing that quietly happens. Pure Node, and it cannot skip: JSZip is a CDN script, so the round trip runs over `src/backup/zip-lite.js` — the app's own stored-zip reader and writer, which is also what makes a backup possible with the CDN blocked — and one case asserts the backup never reaches for a JSZip member that fallback lacks. Since the `.recall` package it also drives a SHARE into a second account — fresh deck and card ids, `[[links]]` and pinned-note anchors rewritten, the sender's storage locators and progress left behind, papers and pictures re-homed, a re-import landing as an update that keeps the recipient's marks, the quick-notes deck merged rather than duplicated — plus a real-prose package that must verify clean (every byte count and SHA-256 in the manifest), a flipped byte caught by CRC, a same-length tamper caught by hash, a package re-zipped inside a folder, the job console's step order and log, Cancel mid-images, and two more coverage floors: every carried meta key must say what a share does with it (`SHARE_META_POLICY`), and every localStorage key the app uses must be classified as a carried setting or not |
| `backup-viewer` | Does the offline viewer inside a backup work the way a person opens it — unzipped into a folder and `index.html` double-clicked, a `file://` address with no server? It is written in the app with the app's own Markdown pipeline, zipped by the app's writer, unzipped on disk, and the server that served the picture is stopped before it is opened, so a picture that still shows is one the backup holds. Then: the folders (an empty one too) and search; Notes with KaTeX in its own font, highlighted code, a cloze that reveals, a highlight's note, the contents; Cards and Study (Space, →); a PDF from `documents/` with its highlights listed by page; the Canvas's paper, pen, shapes, a Block with its math, a diamond Block, a Picture and the page numbers; two parts side by side; the address keeping the place; a dark theme; and `index.html` on its own saying to extract the whole backup |
| `help-coverage` | Does ☰ → Help & Guide tell of what the app does now? One row per feature — the module that does it and a phrase the guide must hold — so a feature that reaches the code and not the guide fails, and so does a row whose module is gone; one row per retired phrase (a Block's ◢ corner, a Canvas Block growing to the page's edge) so the guide stops describing what was taken out. NOMENCLATURE.md and this README are held to the names they own. Static, milliseconds |
| `selector-audit` | Is every control a browser check presses still in the app? It reads every `tools/*-check.mjs` for selectors written out in full — `[data-x="value"]`, `getElementById("id")`, `querySelector("#id")` — and finds each in `index.html`, `src/` or `styles/`, the attribute WITH its value (`"add-page"` under `data-ink-action` is not `data-hw-action="add-page"`). A check that presses a moved button throws and ends with no tally, and every case after it goes unasked: `handwriting` ran none of its last four thousand lines for days after the Canvas's page buttons moved. Selectors a check expects to be missing (asserting something is gone) or makes itself are in its `ALLOWED` list with the reason, and an entry that outlives its selector fails too. Static, no browser |
| `reconcile` | Does the whole two-way sync behave identically end to end against a stand-in backend? |
| `ui-smoke` | Does the app still *work*? 35 real actions driven through the DOM on both builds and compared step by step |
| `selection` | Can you select text in a note without dragging the app's own chrome in with it? 7 real mouse drags. Also that the selection bar offers every one of its tools, grouped by intent: in one press at desktop width, and at 390px in one row of the everyday ones with ⋯ holding all the rest |
| `mobile-select` | The same question with a finger. `touch-action` on every reading surface, the card swipe standing down for a dwelling finger (real touch events), containment suspended under a live selection, the paged snap held off, and the selection bar waiting for the drag to finish. The native long press and its two handles are browser UI and do not exist in headless Chrome, so that half is checked by hand on a real Android device |
| `touch-select` | The same question once more, now that the app OWNS the gesture instead of deferring to it. 69 cases of real touch input: a press timed from inside the page (measured at 4x CPU throttle too, because the native path's 3-4 second wait was a main-thread queue), a hesitation before a scroll giving the press back as a scroll while a press held past that window still slides into a selection, the app's own handles asserted against the boundaries they mark before and after a drag, a press in a block's left gutter, drags in both directions past the anchor, edge auto-scroll, and the painted highlight compared pixel by pixel against the same words unselected. Then whether it is STEADY, which is a different question: a selection surviving a scroll while a tap still dismisses it, the handles coming off the glass while the text moves and landing back on their boundaries after it, a boundary scrolled off the top keeping a grip parked at the edge that can still be dragged, thirty touchmoves inside one frame costing one extend rather than thirty, and one finished selection being described once instead of three times. Then whether it can be TAKEN AWAY, which is a third question and the one the reports kept coming back to: a slow deliberate slide off the press keeping its selection where a flick still hands the gesture back, a press refusing to fire onto a sequence the browser has already committed to scrolling, a drag the compositor takes mid-way ending with the words it had rather than smearing across a page it cannot hold, and a thumb brushing the edge band not taking the page away when only a thumb that DWELLS there should. The half `mobile-select` had to check by hand is drivable here, because handles the app draws are DOM elements. Closes by proving a desktop arms none of it and that a mouse drag there still selects **And the bar that comes up with the words**, at 320, 360 and 390px and on a phone held sideways: its first row is Highlight, ▾, Highlight + note, Make a card, Copy and ⋯, every button and every colour is at least 44 × 44px, ⋯ moves none of that row, and ▾ and Aa open in full on the screen, one at a time |
| `incremental` | When an edit re-splits the note by PATCHING the previous block array instead of re-lexing it, does that give the blocks a full re-lex would? 862 cases over 16 note shapes x 19 edit shapes x 3 positions, plus a coverage floor so a splitter that always refuses cannot pass. Pure Node — it loads the vendored `marked` and lifts the splitters out of `block-cache.js` as text |
| `viewport` | ...and when a note is not lexed at all until the reader comes near each part of it, do those parts add up to the same note? Same corpus, six properties: the spans tile the document and lex to exactly the whole-document blocks; a boundary scan resumed at a safe cut reproduces the full scan's tail; the link-reference prelude derived from the candidate spans alone equals the real one; the heading index agrees with `marked`'s own headings; an edit taken locally leaves cuts that are still real cuts of the edited document; and it takes ordinary edits often enough to be worth having |
| `render-scale` | Does a note still render when it is BIG? Four sizes straddling the 2,000-block chunking threshold, plus how long the thread is blocked while a 2.6MB note opens |
| `interaction` | Once a book-sized note is open, does the app still answer? A press, a selection, the TOC's active row, and a reading position saved and resumed — each measured on a 2.6MB / 24,000-block note at phone size. Also that opening that note did **not** build all of it, and that editing it re-lexes one span rather than the book |
| `phone-fit` | Does Recall fit a small phone, and does New File keep what you just did? At 320, 360 and 390px nothing on Cards is cut off at the side, and the buttons under the card can be pressed. An edit made in the moment before New File — words typed, a card marked, a card still open in its editor, the place in the file — is saved in the file it belongs to, and the question New File asks warns of losing work only when the device could not save. A file with cards and nothing in its Notes opens on Cards, unless this device remembers another tab for it. And every field has text of 16px or more on an iPhone, where Safari zooms the page in on anything smaller: those rules are iPhone-only, so they are applied here by hand, and whether Safari then stays still takes a real iPhone |
| `large-select` | The touch-selection gesture again, on a note long enough to be built AS IT IS READ — a press taken while the note is still settling, a drag across a span boundary, how many pixels the note travels after a highlight, and that a drag through unread chapters promotes no span while the finger is down and every one it queued the moment that finger lifts. Its fixture used to stop one threshold short by accident: paragraph-then-list all the way down has exactly one safe lexer cut, so a 284KB note took the eager path and this file had never once driven the code a real book runs on |
| `notes-menu` | Can you tell what the notes ⋯ menu's controls do, and which way its modes are set, without pressing one to find out? Eleven cases over ten rows, read the way a reader reads them — the label the CSS actually shows, the switch's own word against `aria-pressed`, the two bookmark drawings compared against each other — at desktop width and again at 390px, plus whether a note printed into a paragraph is drawn any differently from the paragraph it landed in, measured as contrast against the page in a light theme as well as a dark one. Also that no row is laid out outside the box that is supposed to hold it, which is how the last one of them once disappeared |
| `teleprompter` | Does ⋯ → Teleprompter scroll a note by itself at about the words a minute it says, and twice as fast when asked twice as much? Does a press on the text stop it before the button comes up — the long-press that selects depends on the text not moving — and does the paused note stay the teleprompter: the same type, the band kept, selectable, with the band and the bar stepped aside for the selection? Then: ▶ carries on from where the text is now, *Carry on by itself* waits out a selection, Escape gives back the Notes text exactly as it was, paged mode is suspended and restored, the end of the note is said, another tab pauses it, the raw editor ends it, and the bar fits a 390px phone. And: the text moves on every frame by an even step, with no long task (scrollTop holds whole pixels only, so the part of a pixel is a transform while it plays, and gone when paused); *By hand* keeps the band, the dimming and the type and moves nothing; the text moves at one steady speed through headings, prose, lists and quotations, and paragraphs read at the words a minute set on a phone, a tablet and a desktop; the same words a minute is the same speed wherever the reader starts — on a heading, a list, a quotation or a paragraph — and a step of the speed is that step in pixels; in a note whose chapters are unlike (long prose, dialogue, long technical words, a section set in three deep, nothing but lists) it is one speed from each of them and after every pause; with frames coming late, the text moves on the screen at the speed set in every second, not only by the session's own account; the time left is what the run then takes, on a note of lists, tables and code, shown as m:ss that goes down a second a second and holds still while paused; and on a desktop ↑ ↓ move the text a line and land one on the band whatever has the focus (Shift+↑ ↓ is the speed), a mouse wheel's click moves two whole lines onto the band while a trackpad scrolls as it always does, and Space and PageDown turn a screen by hand. Also: the countdown and *Carry on by itself* take any number of seconds typed, *After any pause* carries on after ❚❚ as well (backing up the lines *Back up* asks for first), and − +, A− A+ and ← → go by the steps set under ⚙ |
| `tp-time-left` | Is the Notes teleprompter's time left read off the real pace, in pure Node? A sample a second of playing, the last two minutes kept; the pace through the noise of the counts; a move the reader makes taken as a new start, not as pace, with the pace before it still counted; the real pace trusted from ten seconds of playing, nine parts in ten from fifty; the line carried on from its last reading to now; and what is shown counting down a second a second, holding while paused, easing into a new estimate rather than jumping, as m:ss or h:mm:ss. |
| `tp-pace` | Is the speed both teleprompters keep the speed set, in pure Node? A phone's frames — on time, late, a screen changing its rate — through the loop's own sums, looked at by how far the text moved in each second: within 3% of the speed set, during and after. A stall is not a lurch, and is made up by a nudge too small to see; ▶ starts at exactly the speed set. Then what turns words a minute into pixels: a note's prose, read off its markdown from end to end, with nothing of its code, tables, lists, links or formulas. And a PDF's one speed, in which a heading, a table and a figure's labels have no say, read off the same few pages wherever the reader starts |
| `reading-log` | Is the per-chapter reading log right? In Node, against an in-memory project with the section 4f tables: a stretch of reading closes on a new chapter, mode or part, after two quiet minutes or at ten; reading never asks for the file to be saved; a row sent twice, or by two devices, counts once; a renamed heading, a namesake inserted above, a chapter renamed with its opening rewritten and a PDF outline renamed each keep their time, and what cannot be found is not guessed; a move by hand beats an automatic one; a reset travels and a late upload from before it does not count; a file's old in-file log is moved out only once its rows are up, and an older copy cannot bring it back; a project without the tables keeps everything on the device. |
| `pdf-teleprompt` | Does ⋯ → Teleprompter on a PDF read a page in the order it is read — the title and abstract across the page first, then down the left column, back up to the head of the right one, and on to the next page? On a 390px phone, is a column zoomed to fill the width, at about the words a minute it says, with the pages ahead still drawn while it moves? Does a scan with no text in it go the same way, its columns found in the picture? A press stops it before the button comes up, Cards pauses it, Escape gives back the reader's own zoom, and the bar fits the phone. And: *By hand*, the band follows the column under it and the zoom stays the reader's; a page turn in a one-column book carries on at the reading speed, with the band kept, as one gentle slide and with no hurry after it; a heading of one line, the body and a figure's labels go by at one speed; the time left is what the run then takes; and ↓, a wheel's click and ↑ land a line of the page on the band without touching the zoom; and typed seconds, the speed step and *After any pause* work as in Notes |
| `reading-path` | The order a PDF page is read in, worked out without a browser (`src/documents/pdf-reading-path.js`): one column, two, a title and abstract across both, a caption cutting the columns, a figure splitting one, a running head left out, a gutter too narrow to be sure of under *Two columns*, and scans — two columns, a full-width title, a scanner's dark edges |
| `pdf-margins` | ⋯ → Page margins…, the bytes (`src/documents/pdf-margins-core.js`), with no browser: does a page grow OUTWARD with its origin kept, so every highlight, stroke and typed box stays where it was? Does a second change start from the page as it came (60mm then 40mm is 40mm), does *None* give the original box back with the margin paper gone, does a page turned with /Rotate get its margin on the side the reader sees, is an encrypted file refused, and is the Canvas's own paper byte-for-byte unchanged? |
| `pdf-margins-ui` | ...and in the app: the ⋯ row opens the dialog, Apply makes the page on screen wider with what was written before exactly where it was, a typed box can be put in the margin, the file saved *With annotations* has the wider pages and every typed box as a Stamp with its words, narrower margins that would push writing off the page ask first, *None* restores the page, and re-attaching the original file puts the margins back on it |
| `image-controls` | Does every image the renderer renders get a resize grip and a delete button — including the ones in a table cell, a link, or an HTML block — and does using one rewrite that image's own slice of the markdown and nothing else in the note? `marked` is the oracle for what counts as an image. **One press, one picture** is the half that came from the report: a truncated `<img` used to make one slice that ran to the next `>` anywhere in the note, so a single delete took three pictures and a paragraph; an ordinal counted over the shells *on screen* was spent on the slices *in the source*, which on a book built span by span deleted an earlier, off-screen copy instead; and a GFM table row written without leading pipes was converted into a side-by-side image row, taking the table apart. It also asks the question in front of a **hard delete of the stored file** — is anything else still pointing at it? — in both directions, because a substring test got both wrong |
| `image-sync` | Does a picture that arrived by **sync** appear? Both Storage buckets are private, so a rendered `<img>` needs a signed URL and a signature needs a session — and the app opens this device's own decks *before* the session is confirmed, deliberately, so that a lapsed token is not a blank page. That window is where every image in a freshly pulled deck was rendered, found unsignable, and called broken, permanently. It never showed on the device that *uploaded* the picture, whose bytes are in the worker's image cache under the very URL that cannot be fetched — which is the whole of "it works where I made it and nowhere else". Asserts that an image waiting on a signature is not judged, that it resolves itself when the answer lands with no re-render, that one which genuinely cannot be signed **is** still reported, that a pulled deck's images are handed to the worker signed rather than public, and that a storage path survives the round trip through its own percent-encoded URL |
| `mobile-menu` | Does the ☰ drawer still open on a phone with a book on screen? The only check that throttles the CPU and uses a fixture with figures in it, and it times the shared overlay/chrome plumbing directly — all three are why the drawer freeze survived five rounds of profiling |
| `pdf-tall`, `pdf-tall-2x`, `pdf-tall-phone` | A web page saved as one very tall PDF page (14 400 pt), on a 1x screen, a 2x screen and a phone with its CPU slowed four times: while it is scrolled at reading speed without stopping, is what is on screen covered by bands drawn at the screen's density — not soft until the reader stops? Also: no more than four bands kept, the base canvas inside its budget, sharp once still and when scrolling back up, and no long task on the main thread. Run against the viewer before bands, it measures 0 of 76 samples sharp |
| `pdf-document` | Does a PDF deck work — imported, rendered, selected, highlighted, saved and read back? The only check that drives the Document surface, and the only one that can catch an anchor that works in the session that made it and nowhere else. It also reports a page that renders zero text items, which is the signal for a scanned PDF with no text layer: readable, but with no selection and no make-card. Side by side is asserted here too: that it opens beside the page and stacks on a phone, that a card's number matches its badge, that pressing a badge reveals that card instead of opening a window over the page, that moving the split to the other reading surface starts at the top of *its* list rather than keeping a position that meant something in a different one, that a real wheel past the end of the pane's list moves neither the page nor the panel behind it (chaining, not sizing — the landscape-phone pair beside it is the sizing half of the same report), and that a card's "Go to →" lands its highlight in the *middle* of the view while a jump to a page number still lands on that page's top |
| `export-render` | Does what you see in the app come out in the file? Every export is built the way the ⇓ menu builds it and then opened: the notes PDF in each of the three looks (Plain, Minimal, Fancy) with every picture inlined — a picture still waiting to upload included, and the PDFs used to inline none — on white paper in dark ink under a dark app theme, a resized picture at the width it was given, long code wrapped, and the reader's own fonts carried into the print frame. Word is unzipped and read: a resized picture's width, highlight and text colours, maths as pictures rather than TeX, a picture in a sentence on its own line as in the Notes view, run properties in schema order, and each look's face and heading sizes. The picker is asked to remember its answer and to export nothing on Cancel. And a Canvas page exported with a typed block on it differs, pixel for pixel, from the same page without — the page export used to drop every block — with that block in paper colours under a dark theme, "Pages you wrote on" counting a page of handwriting with no note, and its highlights export no longer listing pen strokes that carry no note. Then the page export is printed for real, through Chrome's own PDF writer: `.print-root img` held every printed picture to 55mm, so a whole page came out a thumbnail nobody could read — the page must now span the sheet's width and stand over 230mm tall, on a sheet of its own, with margins that stay white under a dark theme; and a large picture in the notes PDF must print at the Notes view's size, unframed |
| `diagram` | Does a Canvas draw like draw.io? Blocks in a diagram's shapes — Insert's palette of nine, a diamond drawn by its outline with its words kept inside it, the same outline in the static copy every export is drawn from — resized from the top edge and with Shift keeping their shape, sent to front and back. Connectors: a picked-up block's four arrows, one dragged onto another block making a line tied to both, the line following a block WHILE it is dragged and in its record after, a press making a connected copy as ONE undo step (from the bar's ↶ too), square corners, words on a line, Delete leaving the lines tied and Ctrl+Delete taking them, a Shapes-tool arrow tying itself to the block it is drawn onto, and a page of tied lines left alone writing nothing. Several at once: a box drawn round three things picking them, lining up, a group move with its line, Shift-click, copy and paste re-tying the line to the copies, groups picked whole, Delete and Ctrl+A. And the guides and grid a drag snaps to, Alt skipping them, and ⋯ turning them off |
| `canvas-blocks` | Is the Canvas a place you can put blocks on without fighting it? **A pen press on something already on the page draws nothing** — a block, words typed on it, a picked-up shape's handles, a connect arrow — while a drag on bare paper still writes. **Black typed words are light while being typed on a black page**, as they are once put down. **One thing to add**: Insert, in the top row beside ✎ rather than inside the pen's bar, has no Text row, and its Block row arms a block that a tap puts down, open in place to type in, with no window over the page; put down empty, it goes again. **Words in a block can be styled**: selected in the block being typed, they raise the Notes selection bar, whose B makes them bold. A first tap picks a block up, a second opens it; a drag across the words being typed selects them rather than moving the block, and a drag on a picked-up block moves it. **A block keeps its width and its height follows its words**, while typed and once put down, with nothing cut off. **What is written on a page looks like the page it is on**: on White paper under AMOLED, a Block's h1, h3 and links read at 4.5:1 or better in the theme's own hue, its code panel is a light one (and a dark one on Black), a theme change reaches its headings without the Block being touched, and a code panel in a note is still the dark one. **◐ Canvas sets every face**: the words, the headings, the code (inline too) and the page numbers each take their own, a table is a share of the words around it, and headings can be the words' colour; **a Block's own Style wins over all of it** — heading face and colour, code face, weight, line and letter spacing — stored as only what was set, and the words typed in place are set exactly as they are put down. |
| `canvas-type` | Does the Canvas's type hang together, in pure Node? ◐ Canvas has Blocks, Headings, Code and Labels, a face for each offering every font and starting at "as before"; every variable a Canvas setting writes, and every page-wide name it is mapped onto, is read by a stylesheet; the heading colour and the code look have a rule for each choice. A Block's own type is stored as only what was set and reads back whole, its numbers refuse what cannot be drawn, and an unknown face or colour is the default. A mermaid diagram on a page is told its page's colours and its Block's face — unless it configures itself — and a nomnoml one takes the colours and keeps Arial. |
| `canvas-cards` | Can you make a card from the Canvas? **Card** on the lasso's bar, on a picked-up Block's strip and on the bar over several picked, and **▣**'s box and its **Make a card**, each open a card whose answer is a live picture of that spot of the Canvas page (`pdfref:…:canvas`), never a ref to page N of the file's PDF. The picture renders from the Canvas, its **p. N ↗** opens the Canvas, old refs parse as they always did, and tearing out a page moves the refs in the cards with their pages |
| `canvas-setup` | ⋯ → Canvas pages → Page setup…, the numbers and the bytes (`src/documents/canvas-setup.js`, `src/documents/blank-pdf.js`), with no browser: is a Canvas never set up byte-for-byte the file it always was — and one set back to plain grid too? Do the default grid and ruled papers, drawn through the new path, put every line exactly where the first ones did, so changing a line's colour never moves it out from under the words written on it? Does every page keep its top-left corner at (0, 842) and its lines on one lattice, so a page made bigger, smaller or turned moves nothing written on it? Do pages drawn alike share one content stream, does pdf-lib read each page at its own size, and does a page's setup follow it when pages are added, duplicated, moved or torn out? Every number written finite and every byte ASCII, a poster of dots held to a spacing that keeps the file small, and the preview's SVG drawing the same lines as the PDF |
| `canvas-setup-ui` | ...and in the app, through the real dialog: ⋯ → Page setup… opens on the page in view with a picture of it; one page set to A5 landscape dot grid is laid out at that size while the page beside it stays A4, with every Block exactly where it was; a page added after it is dot grid too, and its setup moves with it through duplicate, move and tear-out; a page made smaller than what is written on it asks first, and Cancel goes back to the dialog; every page at once (Letter, ruled, blue at 50%) clears the pages' own and is what the next Canvas starts on; the Canvas PDF keeps each page's size; plain grid again is the very same bytes; View only hides the row; and a Canvas can be started from **Page setup…** on the empty Canvas tab |
| `canvas-extent` | Canvas pages that grow as needed, and Boundless pages, the numbers and the bytes (`src/documents/canvas-extent.js`), with no browser: does every page grow unless set to its size, changing no byte until it has grown? Is a page that grows never smaller than its size, grown right and down only by just enough room in whole steps, held rather than changed at every stroke, and back to its size when what pushed it is gone? Does a Boundless page grow every way, does nothing pass 200 inches, and is a Boundless page's PDF cut to what is on it, turned Blocks included? Does a drag go past only the edges a page grows by? Does a grown page keep its lines on the same lattice, draw dots a row at a time, and leave a fixed page's bytes exactly as they were? Does a page's box follow it when pages are renumbered, and does To the Canvas stack down a last page that grows rather than add pages? |
| `canvas-extent-ui` | ...and in the app: a Block dragged by hand past a page's foot shows the page growing while it is dragged and grows it the moment it is let go, while one carried until the pointer is over the next page goes there, that page outlined, the page it left not grown; a Block put past the foot of a page that grows makes it longer in place — no reopen, the other pages' canvases the very same elements, the reader not moved — and an undo takes the room back; a Boundless page grows left and up with what is on it staying put on screen; the Canvas PDF has the grown page at its full size and the Boundless one cut to what is on it, drawn in tiles, unnumbered, with every Block's words selectable; the web page export is one file with its GIF in it byte for byte, that lays itself out on its own, and in which every Block — a code panel, a diagram in a code panel, a quote, a list, a table, a Block's own code size and wrap — and every text box is the one on the Canvas, measured piece by piece against it, at any zoom |
| `diagram-geom` | The geometry under `diagram`, in pure Node: every block outline (`src/render/node-outlines.js`) inside and reaching its box, a diamond and an ellipse left ON their outline by a line toward a point, sides, insets and turning a box the right way up on a page; and what a drag snaps to (`src/render/snap-guides.js`) — a neighbour's edge or middle within reach, the nearest of several, the grid when nothing is near, a resize snapping only the edges it moves |
| `epub-import` | ...and does importing an EPUB still work? The preview modal, the figure uploads and the decks, driven end to end through the app's own `importEpubFile` against a book built by hand (`tools/epub-fixture.mjs`). It exists because none of it ran at all: a figure-quality control added to the preview read an `imageEntries` the modal was never given, so every book carrying a picture — which is every book — died on a `ReferenceError` before the modal reached the screen, and nothing here noticed. The fixture is shaped around the branches nothing else reaches: a front page the contents does not name, two chapters sharing one file and split at an anchor, figures whose archive names and hrefs are spelled differently in both directions, and an import started before the HTML converter has finished loading |
| `style` | Do the style-panel settings still reach the CSS variables they name? |
| `highlight` | Does a highlight land on the copy of the text you actually selected, in both views? And does a highlight that carries a note say so — a numbered, pressable badge, numbered in reading order from the SOURCE rather than from whatever the lazy renderer has built, never shown for an id whose note was deleted by hand, and costing the line it is on exactly zero pixels. Also that the card listed beside the reading surface wears *that same number*: three surfaces print it, and one function has to be where it comes from |
| `split-parts` | Do two parts of one file both work at once, side by side? Any pair of Cards, Notes, PDFs and Canvas is opened the way a reader opens it — the tab, then the split button and its row — and each must be up with real width, the focused part where the reader already was. Then the model behind it: the part in **focus** is `state.viewMode`, which everything that follows the reader keys off, and the part **beside** it is `state.splitPart`; a press in a pane moves the focus there and re-renders nothing — the same note, the same page elements. A card flips with the notes beside it and the notes take typing beside the cards; scrolling one leaves the other where it was. A tab press while split replaces the focused part and a jump to the part beside lands in it. The PDFs and the Canvas side by side are two papers, one live and one suspended in place (`src/documents/pdf-view.js`, "Two papers side by side"): the pen on each makes it live and its ink is that paper's, neither paper's pages are rebuilt by the swaps, a paper left mid-scroll catches up beside the other without taking the focus, and closing the split parks the paper that leaves so its tab brings back the very same pages. And the split gives way: to the Highlights pane, which shares its column, to another file, and to a window narrower than 720px |
| `note-editor` | Can you format a highlight's note with the keyboard, and does Ctrl+E flip the popup between Live and Source rather than flip the view behind it? Nothing drove the note popup at all before this file — which is how a key bound to "toggle raw/rendered" came to flip a surface the reader was not looking at while they typed into one floating over it. Runs the same battery against the in-place editor in the side-by-side pane, because the two are one editor now and must not disagree about anything — plus what a PRESS means there: a click leaves the note rendered and selectable, a triple-click opens the editor at the word under the pointer rather than at the end of the text, and Ctrl+E flips Live and Source instead of closing the editor. Then that a note really has the Notes' editor: it opens drawn, the `/` menu and the `[[` picker open over it and write into it, Esc closes the menu before the note, a note and the Notes can both be in Live editing without mixing their text or their undo, and Source is there when Live editing cannot load. Then the floating pill over both, in raw and in rendered mode: that it appears at all, that it offers formatting and highlight but not cloze or split-out, and that what it writes lands in the note rather than in the note behind it |
| `frame-card` | Can you actually write in a "Make a card" panel, does everything in it scroll, and can you still use the page behind it? Its answer field wore the syntax-highlight mirror without the class the mirror depends on, so the mirror painted over the textarea in a different font and padding — the caret and selection hidden, the text drifting from where typing landed — and the panel was a grid with no height cap, so a long answer and its preview ran off both ends of the screen. It was also a modal: a layer over the whole screen that swallowed every scroll aimed at the PDF or the notes, and only one could exist, so a second card meant throwing the first draft away. At desktop and phone sizes: the textarea is what is under the pointer, the mirror matches it and scrolls with it, the preview and the panel body each scroll, the notes behind take the pointer and the wheel, Ctrl+B/Ctrl+Z/the toolbar format the answer, Ctrl+E folds the preview instead of flipping the notes, a second "Make a flashcard" opens a second panel that leaves the first draft alone, each Add adds its own card, Add with no question keeps the draft, and on a phone the panel is a bottom sheet with the page live above it |
| `paged` | Can you reach the end of a note in paged reading mode, at every note length — and does it read as ONE note? Paging used to give the columns one CHAPTER at a time, which is what bounded the layout cost, and which meant every chapter ended partway down a column with the next one starting a page later: "when chapter 4 ends there's still a lot of space remaining in column 2, but the next chapter started one page ahead". The columns are given a SPAN now — a run of consecutive chapters packed to a budget — so a paper is one uninterrupted flow, and where a span does end the boundary is measured onto the page boundary nearest it. Asserted on both shapes: six `##` sections make exactly one wrapper with no section beginning at the top-left of a page, and on a 60-chapter book each span's flow is a whole number of pages with no block lost or repeated at a seam. The old build fails all of them — 616px of blank column at every seam, and `Ch 4/6 · 1/1` |
| `ribbon` | Does the chapter ribbon agree with where the reader is? |
| `toc-binding` | ...and does the Nth row of the **contents** take you to the heading it names? A row is a descriptor scanned out of the source, a jump needs an element, and the two were married by position — which is wrong whenever the two sides disagree about how many headings a note has. `- ## thing` and a raw `<h2>` render as headings the contents deliberately does not carry, so every row after one of them named the heading *before* it; a note built span by span has most of its headings not in the document at all, and the whole-view pass began at descriptor 0 regardless. Ten note shapes in five build states, plus the raw-editor jump, driven through the real modules in a real browser. `viewport` proves the descriptors are right and `ribbon` proves the band tracks the reader; neither can see a row that names one heading and lands on another |
| `precache` | Is every module, stylesheet and vendored file the app needs actually in the worker's precache — and preloaded? |
| `vendor` | Are the vendored libraries present, unmodified, and precached? |
| `session` | Does a launch keep the user **signed in**? The app asked for the password on almost every launch, and never because the session was gone: every way of FAILING to confirm one — a refresh that hangs behind a captive portal, a project that was asleep, a refresh token rotated out from under a resumed PWA — returned the same `null` as a deliberate sign-out, and boot read that null as "signed out". So this drives the real page with `getSession` failing in each of those ways in turn and asks the only thing the user cares about: is the login overlay in my face, or are my decks? Then the case none of those could reach, because it is not a failure to CONFIRM a session — it is supabase-js **deleting its own session record** when it decides a refresh has failed for good. From that moment `getSession` answers null for ever, `autoRefreshToken` has nothing to refresh, and no reload can put it right: the sign-in was never revoked, and the one thing that could have re-established it was thrown away. Recall keeps its own copy of the refresh token beside supabase-js's (`SESSION_BACKUP_STORAGE_KEY`), and this case spends it — against the real vendored client, with the project's token endpoint answered rather than stubbed away, so what is asserted is that the app is actually signed back IN and syncing, not merely that it was spared the wall |
| `offline` | Does the app **start** with no network, a blocked CDN, or a CDN that hangs? |
| `release-check` | Does a release reach an existing install, does it work offline — and does it still work offline *after* the update? |

The browser-driven ones block `cdn.jsdelivr.net` and take a free port from the
OS rather than a fixed one. Both were sources of failures that had nothing to do
with the code. `offline-check` blocks it deliberately, as the thing under test:
it asserts the app still starts, and that nothing on the boot path asked for
that origin at all.

Serve every one of them; `sw.js` and the icons are what make the app installable and usable offline.

### How `src/` is laid out

Still no build step: the browser resolves the imports itself. One folder per
area of the app —

| Folder | What lives there |
|---|---|
| `core/` | Values everything shares: `state`, the `el` DOM map, constants, the build stamp, the on-demand CDN loader, and the one flag that says a finger is mid-gesture on a reading surface. **These import nothing** |
| `cloud/` | The user's Supabase project: config, auth, deck rows, the network policy every call goes through |
| `sync/` | Two-way sync — the per-card merge, tombstones, push/pull, and the deletion guards. `document-sync.js` is the same four things for a paper's annotations: a per-record timestamp, a merge on the pull, a reconcile against the cloud's real row before the push, and a tombstone for a deleted highlight. The rule everything here rests on is written above `pushLibraryDeckToCloud`: **a push is a merge of every class of content, never a replace** — one deck-level `updatedAt` decides the direction, so a device never pushes AND pulls the same deck, and any device with a local change of any kind pushes. A push from a device that did not touch class *C* must leave the cloud's copy of *C* alone, for all twelve of them, and `tools/sync-reconcile-check.mjs` asserts that once per class so the next key added to the meta bag without a rule fails there rather than in somebody's library. The notes body was the one class where it was false: both conflict gates asked whether the DECK had moved, which is true when one ink stroke moved it, so two devices with a note open conflicted on every sync and the push sent an untouched older body over the other device's edit. `syncTextFingerprint` (in `diff.js`) is the body as the cloud last held it, in eight bytes on the index entry, and it is what lets the gates ask the question they meant. `notes-merge3.js` is what happens when both devices really did type: a line-based three-way merge against the body they last agreed on, so edits three paragraphs apart are applied together and only the same lines are a question. And the write underneath all of it is a compare-and-swap now — an UPDATE predicated on the `updated_at` the merge was computed against — because every merge is computed against a row read once, up front, and whatever landed in the gap used to win the whole column |
| `storage/` | The device's own copy: IndexedDB deck store, autosave, quota, the storage panel. `deck-tab.js` is which panel each deck was last left on, per device — a leaf importing nothing, because `documents/doc-slot.js` reads it and that module must not take part in a cycle |
| `library/` | My Files: the local index, folders, rows, tiles, drag and drop, and reading a whole folder as one document |
| `render/` | Markdown → HTML: math, clozes, note links, diagrams, tables, and the block cache that keeps huge notes fast. Also the pen: `ink-engine.js` is the stroke engine every drawing surface is driven by (a canvas per host for finished ink, one shared pair over it for the stroke under the nib and the frames drawn ahead of it), `ink-paint.js` turns points into the filled outline that makes a line vary in width, `ink-shapes.js` decides — reluctantly — when a held stroke meant a circle, and `ink-predict.js` decides how much of the browser's guess at where the nib is going next is worth drawing (all of it is the tail people see hanging off the end of a letter). Past ~2,000 blocks a note is cut into spans at provably safe lexer boundaries and each span is lexed and built only as the reader comes near it, so opening a note costs a screenful rather than a book (`viewport` above is the proof) |
| `notes/` | The notes view: editing, the caret, scroll anchoring, the foldable TOC and its Highlights section (the tree itself is `toc-tree.js`, drawn for the note's contents and the paper's alike), paged reading (`chapters.js` works out where the SPANS are — what one multi-column flow is given — and `paged-view.js` cuts each span's boundary onto a page boundary), selection — including the touch-selection controller, which owns the gesture on every reading surface including the PDF — links, and the notes attached to highlights: `note-editor-kit.js` is that editor, built once for the popup and for the cards listed beside a reading surface |
| `documents/` | The Document surface: a PDF rendered page by page by pdf.js, its highlights (text runs, dragged regions *and* pen strokes — all stored in PDF user space so they survive a zoom and a reload; `pdf-ink.js` is the pen, including the one rule that makes it work without a mode: a pen draws, a finger scrolls, and a press too short and too still to be either is a tap that passes through), its contents drawer — the file's own outline where it has one, and a contents read out of the type on its pages where it does not, cached on the deck — the blocks dropped onto its pages (`pdf-blocks.js`: markdown, or a picture, each a rectangle in the page's own points — dropped by `+ Text`, picked up by a press so that Delete, the arrows, Ctrl+D and `[`/`]` mean it, and undoable, which a tombstoned delete had no way to be. A block carries no header of its own any more — Style, Edit and Delete used to be three buttons drawn across the top of EVERY block, permanently, for controls that act on at most one at a time; picking one up now surfaces them in `#inkRailBlock` over the page (`ui/ink-rail.js`), the same place a lassoed stroke's own actions already live in Selection, and the whole block is the drag handle in the bar's place; what one LOOKS like is `block-style.js`: a fill and an ink as TOKENS resolved per theme, for the reason the pen's colours are; a size, a code size and a picture width as typed NUMBERS, in the page's own points, because `xs s m l xl` is five sizes and no sixth and because the app's own settings panel already writes down the rule — no sliders, no clamps, whatever you type is applied; a face out of the same thirty-two the Style panel offers (`ui/theme-catalog.js`, resolved and fetched by `ui/fonts.js`); an alignment, a frame, whether the height follows the text and whether code wraps. Written onto the record only when it is not the default, because that array is re-sent whole on every push — and remembered per device in `storage/ink-prefs.js` beside the pen's own colour, so the next block starts where the last one ended. The controls are one panel in two homes (`block-style-bar.js`, in the editor window and in a popover on the block): a Fill/Text switch over ONE row of chips, a typed size and three alignment icons, and everything else behind one `More` — which is the shape `style-schema.js` reached for the same reason, after the first version put seven rows of pills on screen at once), the notes printed under each page, and the device/cloud store the file itself lives in. A deck has TWO document slots, not one — `doc-slot.js` is the leaf that names them: `meta.pdf` is the paper somebody gave us and `meta.notebook` is paper this app wrote itself (`blank-pdf.js`; add/tear-out/paper are `notebook.js` regenerating that file, and every page shares one content stream, so sixty pages is under ten kilobytes and a rewrite is cheaper than an incremental edit). One shelf was what made the app say "this deck already has a PDF" to somebody who wanted to write beside one. The marks stay in one array each with a `doc` field saying which paper they are coordinates into, because `mergeRecordsById` carries fields it does not know about straight through — so one more field is free everywhere and a second array is free nowhere. Diagrams are drawn from the same records: a block's outline (`style.shape`, geometry in `render/node-outlines.js`), connectors that are lines and arrows tied to the blocks and boxes they join and follow them (`pdf-connectors.js` — the tie is the record's `ends`, its points a copy kept up to date, so every export draws it without knowing what a block is), several things picked up, arranged, copied and grouped at once (`canvas-selection.js`), and the guides and grid a drag snaps to (`pdf-guides.js`, geometry in `render/snap-guides.js`), all drawn in a layer over each page (`pdf-diagram-layer.js`). An edit that touches blocks and shapes together is one undo step on the blocks' ring (`runDiagramEdit`) |
| `cards/` | Studying: the card view, swipe, the All Cards panel, deck actions |
| `editor/` | The raw editor: its highlight mirror, text transforms, toolbars |
| `handwriting/` | The **Canvas** tab, which IS the Document surface rather than imitating it: the same `#documentStage`, in the same box the PDF tab uses, showing the deck's other document (`src/documents/doc-slot.js`). So what you write on is a real PDF, laid out by pdf.js, with the pen storing strokes in the document's own user space, and a deck can carry a paper to read AND blank pages to write on. Building a second surface here instead would have meant a second render loop, a second IntersectionObserver, a second zoom and a second coordinate system, each with every bug the first one has already had. It was a full-page overlay opened from the ☰ drawer until it was not, and the overlay cost three things: a surface scoped to one deck living in the menu that holds what is true of the app, a forced refit on every open, and — the reported one — a `desynchronized` ink canvas re-parented into a `position: fixed` box on every open, which is flicker on the one surface whose whole job is keeping up with a nib. (No ink canvas is desynchronized any more: on a Samsung tablet that flag turned the page black under the pen for the length of every stroke.) Its controls are the Document surface's own furniture, over the page: `+ Text`, `+ Image` and `+ Page` are a group on the pen's rail, and the paper and the tear-out are rows of `⋯`. Those three say those words now, and did not: they were `+✎`, `+📷` and `+▯` — a plus jammed against a pencil, a full-colour camera emoji standing a head taller than every monochrome glyph beside it, and a rectangle that is tofu on any font without it — crammed two glyphs at a time into a 30px square. Clear was `⎧`, which is not a symbol for anything: it is the top hook of a curly brace. Copy and Duplicate were two squares nobody could tell apart. `styles/56-pen-text.css` had already written the rule down while solving the same problem for one button — there is no symbol for this that renders on Android, iOS and desktop alike — so the controls that are reached for constantly and ARE iconic (the pen, the eraser, the lasso, undo, redo) keep their glyphs, and everything a reader had to stop and decode carries the word instead, as a pill the height of its neighbours. Snap shapes moved out of the tool group with them: it is a switch that holds across every tool, it wore the same solid accent fill the armed tool wears, and a row answering "which ONE tool is armed" was lighting two buttons at once. They were briefly lifted into `#viewModeRow` beside the document's, and that row is a NOWRAP flex line with a budget — four tabs plus nine controls in 390px, and the tab labels came out clipped mid-word as `CAR NOT DOCU WRI`. A row does not get wider because you put more in it. What else is in this directory is the drawing SHEET's paper: `pages.js` is a leaf that knows what a page is, `paper.js` is the stack and the engine over it, `rail.js` is the pen's controls — which existed twice until it |
| `format/` | Selection-driven formatting: cloze, highlight, locating a rendered selection in the source. `ink-strokes.js` is the wire format for handwriting — quantised, delta-encoded and base64url, because these ride in a JSONB bag that is re-sent whole on every sync and plain JSON would be ten times the size; `ink-svg.js` is the same strokes as a file, with the encoding kept inside the drawing so it can be re-opened. The fenced highlight-note block has two leaves nothing else imports — `notes-fence.js` for where it starts and stops, and `highlight-notes-merge.js` for the one parser, the one writer and the merge, so the sync path and a Node check can read the format without dragging in the surfaces that write it |
| `import/` `export/` | Getting decks in (markdown, zip, EPUB, URL) and out (markdown as a folder with its pictures, PDF, DOCX, HTML, SQL) |
| `images/` | Upload, the compression level chosen before it, the offline outbox, paste and drag handling, in-place resize and delete; `keep-web-images.js` copies a file's web pictures into storage and points the file at the copies |
| `backup/` | The `.recall` package — one format for a whole-library backup and for decks shared with someone else: decks, images, the PDFs themselves, highlights and ink, the folder tree, your place in each note and your settings — and the two ways back in. `archive-format.js` is the leaf that says what a package IS, including the tables of which of the app's data it carries, what a SHARE does with each piece, and which settings travel; `zip-lite.js` reads (lazily, CRC-checked) and writes (narrated, never waiting on a CDN) every package; `job-console.js` is the panel every long job shows — steps, the item in hand, counters and a log; `restore.js` merges a backup into your own library; `share-import.js` imports somebody else's decks as your own, with ids, links, pictures and papers re-homed; `share-dialog.js` asks what a backup or a share should include, for every scope (the library, a file, a folder, ticked files); `viewer-pack.js`, `viewer-shell.js` and `viewer-render.js` write the offline viewer (`index.html` + `viewer/`) into every package — the data (pure, so the Node check runs it), the page itself, and the app's Markdown pipeline run off-screen |
| `quick-notes/` | The Quick Notes file and its board. The file has the same id on every device (`quick-notes-<user>`) and is never deleted as a file, only note by note, so the sync treats it differently in one way: a note missing from the cloud is dropped here only if `meta.quickNotesDeleted` says it was deleted (`quickNotesDeletedIn` in `palette.js`), and is sent again otherwise. Every write to one note goes through `store.js` A saved **word** is a card in the same file with `category` = `qn:words`, so sync, backup and source links needed nothing new: `words.js` says what one is and how its answer is written and read, `word-meanings.js` gives all of a word's meanings (and looks up the ones a word saved before does not have), `words-tab.js` is the Words tab (the drawer's list is made of the same rows, in `src/panels/drawer-words.js`), `word-view.js` is one word at a time, swiped through, `practise.js` the round and `words-export.js` the four exports. A word met in a second file is still one card; the further file is a *place*, kept in `meta.noteAnchors` under `<card id>@<place id>` (`word-places.js`), so everything that deletes or renumbers cards has to take those keys with it |
| `dictionary/` | Looking a word up: `lookup-text.js` turns a selection into the word and the forms to try, `files.js` fetches and keeps the files and says why one could not be had, `lookup.js` reads those in `dictionary/en-2/` and asks online when none has it, `hindi.js` reads those in `dictionary/hi-3/`, `say.js` turns phonetic symbols into Hindi letters and plain English, `speak.js` is 🔊, `context.js` finds the sentence, `popup.js` is the card that opens, `word-mark.js` keeps the word lit under it, `saved-marks.js` draws the lines under saved words, `settings.js` is the ⚙, `download.js` downloads the whole of it in the background, and is the row in ☰ |
| `ui/` `panels/` `pwa/` | Chrome, overlays, navigation, themes; the cloze panel, the Highlights section each reading panel's own drawer carries, and `highlight-cycle.js` — a continuous editor of every highlight and its note, in a pane beside the paper or the note it is about, with ◀ ▶ to walk through them — or, with the ≡ in its own bar, holding the whole panel on its own, for reading your highlights back without the page beside them. That is a WIDTH and not a view: the deck, the surface and `state.viewMode` are unchanged, and a press on any "Go to →" puts the page back first (a stage with no box has no geometry to scroll to). There is no Highlights *tab* any more: it rendered these very cards, through the same `highlights-editor.js`, somewhere you had to leave the reading surface to reach; the service-worker client and App Info |

**The one rule that matters:** `core/` imports nothing from the rest of the app.
Modules elsewhere import each other freely — that is safe, because what crosses
those edges is function declarations, which are hoisted before any module runs.
What is *not* safe is a top-level `const X = somethingImported` inside a cycle:
it evaluates immediately and throws. Shared values therefore live in a module
that imports nothing. `node tools/module-symbols.mjs` enforces this.
