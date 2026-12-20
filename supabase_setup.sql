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
