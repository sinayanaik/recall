// Every relative import in src/ carries ?v=__BUILD__, substituted by
// .github/workflows/deploy.yml. Without it, a release could serve a new
// main.js against a browser- or worker-cached copy of an old dependency — the
// mixed-build failure this repo has already shipped twice. deploy.yml and
// tools/module-symbols.mjs both refuse a relative import without it.

import { runBrokenImageScan } from "./backup/broken-images.js?v=__BUILD__";
import { runRestoreFlow } from "./backup/restore.js?v=__BUILD__";
import { backUpDecks, backUpLibraryWithOptions } from "./backup/share-dialog.js?v=__BUILD__";
import { appInitialized, bootApp, ensureLocalLibraryOwner, initAppForUser, recoverSessionIfPossible, setAppInitialized, setupAuthListener } from "./boot.js?v=__BUILD__";
import { clearAllCardDropTargets, closeAllCardsPanel, deleteAllCard, goToCard, handleAllCardDragOver, handleAllCardDragStart, handleAllCardDrop, insertCardAfter, pushCardUndoSnapshot, redoCardAction, setAllCardStatus, snapshotCardsState, undoCardAction } from "./cards/all-cards-edit.js?v=__BUILD__";
import { adjustCornellRowHeight, allCardsAnswersVisible, allCardsCompact, bumpAllCardsRenderId, flipAllCard, handleAllCardDragEnd, openAllCardsPanel, renderAllCards, setAllCardsAnswersVisible, setAllCardsCompact, setAllCardsFilter, toggleAllCardEditor } from "./cards/all-cards.js?v=__BUILD__";
import { showCard } from "./cards/card-view.js?v=__BUILD__";
import { flipCard, moveCard, navigateCard, replayDeck, resetQuiz, shuffleCards } from "./cards/deck-actions.js?v=__BUILD__";
import { createNewDeck, newDeckInFolder } from "./cards/new-deck.js?v=__BUILD__";
import { questionFitDeferredBySelection, scheduleLiveQuestionFit } from "./cards/question-fit.js?v=__BUILD__";
import { handleDiagramPointerDown, handleDiagramPointerEnd, handleDiagramPointerMove, handleDiagramWheel, handlePointerCancel, handlePointerDown, handlePointerMove, handlePointerUp, handleStylePanelTouchMove, handleStylePanelTouchStart, handleStylePanelWheel, handleTouchCancel, handleTouchEnd, handleTouchMove, handleTouchStart, hasCardTextSelection, isCardActionTarget } from "./cards/swipe.js?v=__BUILD__";
import { describeAuthError, getCachedSession, handleLogin, handleSignup } from "./cloud/auth.js?v=__BUILD__";
import { closeStylePanel, handleStyleEnvironmentChange, loadStyleFromWeb, openStylePanel, syncStyleToWeb } from "./cloud/style-sync.js?v=__BUILD__";
import { onS3ImageIndexChange, refreshS3ImageIndex } from "./cloud/s3-images.js?v=__BUILD__";
import { resolveStorageImages, resolveUnresolvedStorageImages } from "./cloud/storage-urls.js?v=__BUILD__";
import { onS3ConfigAdopted } from "./cloud/s3-config-sync.js?v=__BUILD__";
import { clearSupabaseConfig, initSupabaseClient, isSignedIn, onSigningReadyChange, reloadSupabaseLibrary, saveSupabaseConfig, setSignedIn, setSignedInListener, setSupabaseClient } from "./cloud/supabase-client.js?v=__BUILD__";
import { closeWebDeckExportMenus, markWebDeckExportMenuOpen } from "./cloud/web-decks.js?v=__BUILD__";
import { deckEmptyNewBtn, deckEmptyWebBtn, el, onDomReady } from "./core/dom.js?v=__BUILD__";
import { inkPenIsDown, notesAutoScrolling, noteWheelActivity, readerActedSince } from "./core/gesture.js?v=__BUILD__";
import { assertBootLibraries } from "./core/lib-guard.js?v=__BUILD__";
import { ensureTurndown } from "./core/lib-loader.js?v=__BUILD__";
import { state } from "./core/state.js?v=__BUILD__";
import { formatStorageBytes } from "./core/text.js?v=__BUILD__";
import { handleToolbarClick } from "./editor/toolbar-actions.js?v=__BUILD__";
import { closeAllEditToolbarDropdowns, closeMainMenu, initToolbars, setCloseMainMenu, setIsMainMenuOpen, toggleClozes } from "./editor/toolbars.js?v=__BUILD__";
import { tripleClickAllCardToEditor, tripleClickCardToEditor } from "./editor/triple-click.js?v=__BUILD__";
import { exportAllMyDecks, exportSelectedMyDecks } from "./export/decks.js?v=__BUILD__";
import { closePrintPreview, printPreviewOpen } from "./export/pdf.js?v=__BUILD__";
import { generatePdfDirectly, handleExportAction, handleExportDocumentAction, handleExportHighlightsAction, handleExportNotesAction } from "./export/run.js?v=__BUILD__";
import { askExportTheme, chosenExportTheme, paintExportThemeOptions } from "./export/theme-dialog.js?v=__BUILD__";
import { saveExportTheme } from "./export/themes.js?v=__BUILD__";
import { eraseNotesSelection, makeClozeFromSelection } from "./format/cloze.js?v=__BUILD__";
import { closeAllRenderMenus, handleRenderToolbarAction, initRenderToolbars, renderFormatDefaults, renderTargetConfig, setRenderDefault } from "./format/render-toolbar.js?v=__BUILD__";
import { applyPillHighlight, applyPillMarkHex, applyPillMarkStyle, buildPillHighlightMenu, closePillHighlightMenu, refreshPillHighlightMenu, refreshPillHighlightSwatch, clozeTextareaSelection, eraseTextareaSelection, extractSelectionToNote, hideNotesSelectionButtonUnlessPinned, pillActionTarget } from "./format/selection-tools.js?v=__BUILD__";
import { markBrokenImages } from "./images/broken.js?v=__BUILD__";
import { revokeLocalImageUrls } from "./images/outbox.js?v=__BUILD__";
import { allImageFiles, dragContainsImage, animatedSourceUrlFromTransfer, insertTransferImages, ownPictureFromTransfer } from "./images/paste.js?v=__BUILD__";
import { imagePickerActive } from "./images/upload.js?v=__BUILD__";
import { loadFiles, loadSample, showImportSourceDrawer, stagePastedMarkdown } from "./import/files.js?v=__BUILD__";
import { htmlToMarkdown } from "./import/html-to-markdown.js?v=__BUILD__";
import { headingNumbersOn, stripTypedHeadingNumbersFromMarkdown } from "./notes/heading-numbers.js?v=__BUILD__";
import { clearImportStaging, commitStagedImport, importAimFolder, importDestinationFolder, importStaging, renderImportReview, toggleWebPageClutter } from "./import/staging.js?v=__BUILD__";
import { fetchUrl } from "./import/url.js?v=__BUILD__";
import { closeAllDeckTileMenus, createFolder, revealLocationInTree, setAllFoldersExpanded } from "./library/folder-tree.js?v=__BUILD__";
import { normalizeDeckCategory, setKnownFoldersChangedHook } from "./library/folders.js?v=__BUILD__";
import { READING_PLACE_META_KEYS, flushIndexBatch, lastAdoptedMetaChanges, readLocalDeckIndex, reconcileOpenDeckWithStore, setDeckContentSavedHook, setDeckOpenedHook, setDeckReloadedInPlaceHook } from "./library/local-library.js?v=__BUILD__";
import { checkDeckFreshness, startRealtimeSync, stopRealtimeSync } from "./sync/live-sync.js?v=__BUILD__";
import { categorizeSelectedMyDecks, deleteSelectedMyDecks, loadDeckEntry, loadSelectedMyDecks } from "./library/my-decks-actions.js?v=__BUILD__";
import { hydrateMyDecksIcons } from "./library/my-decks-icons.js?v=__BUILD__";
import { closeMyDecksMoreMenu, closeMyDecksNewMenu, currentMyDecksFolder, myDecksSearchTimer, setMyDecksSearchTimer, toggleMyDecksMoreMenu, toggleMyDecksNewMenu } from "./library/my-decks-menu.js?v=__BUILD__";
import { setMyDecksDisplay, setMyDecksSort, setMyDecksView } from "./library/my-decks-prefs.js?v=__BUILD__";
import { myDecksSearchTop, renderMyDecksList, repaintMyDecks, restoreMyFilesScrollOnNextPaint } from "./library/my-decks-render.js?v=__BUILD__";
import { FOLDERS_SYNCED_EVENT, pushFoldersSoon } from "./cloud/folder-sync.js?v=__BUILD__";
import { clearMyDecksSelection, selectAllShownMyDecks, selectedMyDecks, selectedMyFolders, updateMyDecksBulkBar } from "./library/my-decks-selection.js?v=__BUILD__";
import { openTrashDialog } from "./library/trash-dialog.js?v=__BUILD__";
import { captureNotesAnchor, captureSourceAnchor, jumpToNoteForCurrentCard, openFileAnchor, scheduleNoteJump } from "./notes/anchors.js?v=__BUILD__";
import { createCardFromNotesSelection } from "./notes/frame-card.js?v=__BUILD__";
import { markOpenOffsets, noteMarkNode, verifiedSourceMarkIndexFor } from "./notes/anchors.js?v=__BUILD__";
import { refreshHighlightBadges, setHighlightBadgeHandler } from "./notes/highlight-badges.js?v=__BUILD__";
import { closeHighlightNoteEditor, isHighlightNoteEditorOpen, openHighlightNoteEditor } from "./notes/highlight-note-editor.js?v=__BUILD__";
import { goToBookmark } from "./notes/bookmark.js?v=__BUILD__";
import { initNotesCaretLine } from "./notes/caret-line.js?v=__BUILD__";
import { scheduleNotesCaretCheck } from "./notes/caret.js?v=__BUILD__";
import { installSlashMenu } from "./notes/slash-menu.js?v=__BUILD__";
import { loadCustomCallouts, onCustomCalloutsChanged } from "./notes/callout-store.js?v=__BUILD__";
import { installCalloutSync } from "./cloud/callout-sync.js?v=__BUILD__";
import { refreshLiveDecorations } from "./notes/live/live-editor.js?v=__BUILD__";
import { preloadLiveEditing } from "./notes/live/live-switch.js?v=__BUILD__";
import { installNoteLinkPicker } from "./notes/link-picker.js?v=__BUILD__";
import { isInkSheetOpen, redoInkSheet, repaintInkSheet, undoInkSheet } from "./notes/ink-sheet.js?v=__BUILD__";
import { followNoteLink, revealNoteHeading } from "./notes/note-links.js?v=__BUILD__";
import { initNotesHeadOverflow } from "./notes/notes-head-overflow.js?v=__BUILD__";
import { initNotesFoldTwisties, invalidateRenderedBlockCache } from "./render/block-cache.js?v=__BUILD__";
import { initNotesSectionLines } from "./notes/section-lines-gutter.js?v=__BUILD__";
import { installCodeCopyCleaner } from "./render/code-marks.js?v=__BUILD__";
import { commitNotesEditIfActive, enterNotesEditing, isNotesEditing, isProgrammaticNotesScroll, onDeckSwap, renderNotesViewPinned, setNotesScrolledSource, toggleAllNotesHeadings } from "./notes/notes-view.js?v=__BUILD__";
import { sourceFromRawEditor } from "./notes/notes-edit-split.js?v=__BUILD__";
import { initPagedNotes } from "./notes/paged-view.js?v=__BUILD__";
import { initNotesResizeHold, noteSettledNotesPosition, scheduleSettledNotesCapture } from "./notes/resize-hold.js?v=__BUILD__";
import { findRawOffsetForRenderedPoint } from "./notes/raw-offset.js?v=__BUILD__";
import { flushReadingPositionSave } from "./notes/reading-position.js?v=__BUILD__";
import { rawOffsetForCurrentNotesScroll, scheduleReadingAnchorCapture, setReadingAnchorCapturedHook } from "./notes/scroll-anchor.js?v=__BUILD__";
import { activeEditingTarget, beginSelectionGesture, currentNotesSelectionMarkdown, currentSelectionPlainText, endSelectionGesture, ensurePillSelectionCapture, hideNotesSelectionButton, noteSelectionChanged, pillSelectionCapture, placeTouchBarMenu, scheduleNotesSelectionCheck, selectionGestureIsLive, setDocumentPillCaptureHook, setPillSwatchPaintHook, setSelectionBarExpanded, suspendSelectionBarForScroll, textareaSelectionRect } from "./notes/selection.js?v=__BUILD__";
import { clearTouchSelection, initTouchSelection } from "./notes/touch-selection.js?v=__BUILD__";
import { recordNotesTyping, redoNotes, undoNotes } from "./notes/notes-history.js?v=__BUILD__";
import { closeMarkMenu, initMarkMenu, setMarkMenuActions } from "./notes/mark-menu.js?v=__BUILD__";
import { markDrawerHighlightsDirty, setDrawerHighlightsOnlyHandler, setDrawerRowJumpHook, setDrawerSideBySideHandler } from "./panels/drawer-highlights.js?v=__BUILD__";
import { cycleToLocator, initHighlightCycle, isHighlightSplitOpen, openHighlightSplit, refreshHighlightCycle, refreshHighlightSplitSpace, repaintHighlightLink, splitFollowsViewMode } from "./panels/highlight-cycle.js?v=__BUILD__";
// The two index builders the contents drawer's Highlights half already uses.
// Imported HERE, not by the mark menu, which is reached from the document
// surface this module's own subtree imports — see setMarkMenuActions.
import { documentHighlightEntries, noteHighlightEntries } from "./panels/highlight-index.js?v=__BUILD__";
import { mountExportSectionPicker } from "./panels/highlight-sections.js?v=__BUILD__";
import { notifyHighlightsChanged, setHighlightsChangedHandler } from "./format/highlight-edit.js?v=__BUILD__";
import { setMarkOrdinalResolver } from "./format/highlight.js?v=__BUILD__";
import { closeNotesToc, ensureNotesTocBuilt, flashNotesHeading, initNotesTocFolding, isNotesTocOpen, markNotesTocDirtyFromEditor, notesTocHeadings, notesTocScrollFrame, rawNotesHeadings, scrollNotesEditToHeadingIndex, scrollNotesHeadingIntoView, setNotesTocScrollFrame, tocPushesNotes, toggleNotesToc, updateNotesTocActive } from "./notes/toc.js?v=__BUILD__";
import { closeClozePanel, openClozePanel, toggleClozePanelAll } from "./panels/cloze-panel.js?v=__BUILD__";
import { appInfoBtn, appInfoCheckBtn, appInfoCloseBtn, appInfoHealthBtn, appInfoModal, appInfoReloadBtn, closeAppInfoModal, forceRefreshAppInfo, openAppInfoModal, runProjectHealthCheck } from "./pwa/app-info.js?v=__BUILD__";
import { initDiagnosticsPanel } from "./pwa/diagnostics-panel.js?v=__BUILD__";
import { initExtensionStore } from "./extensions/extension-store.js?v=__BUILD__";
import { FOREGROUND_SYNC_IDLE_MS, lastHiddenAt, onlineReconcileTimer, setLastHiddenAt, setOnlineReconcileTimer, updateOnlineIndicator } from "./pwa/online.js?v=__BUILD__";
import { installIncomingFiles, whenAppShellShown } from "./pwa/incoming-files.js?v=__BUILD__";
import { applyUpdate, installManifestLink, registerServiceWorker } from "./pwa/service-worker-client.js?v=__BUILD__";
import { addQuickNoteCategory, assignQuickNoteCategory, closeQnCatMenu, closeQnCatModal, closeQuickNotesBoard, copyQuickNote, deleteQuickNote, deleteQuickNoteCategory, jumpToQuickNoteSource, layoutQuickNotesGrid, openQnCatMenu, openQnCatModal, openQnRecolorMenu, openQuickNotesBoard, qnBoard, qnNewColor, renameQuickNoteCategory, renderQnColorPicker, renderQuickNotesBoard, saveQuickNote, setQnNewColor, setQuickNotesTab } from "./quick-notes/board.js?v=__BUILD__";
import { closeDiagramModal, zoomDiagramBy } from "./render/diagram-zoom.js?v=__BUILD__";
import { scheduleMarkdownTableFit } from "./render/tables.js?v=__BUILD__";
import { deckSnapshotCache, deckStoreChannel, deckStoreRequest, indexedDbUnavailable, pendingDeckWrites, scheduleDeckAutosave, setDeckStoreChannel, setDeckWriteListener, touchDeckSnapshotCache } from "./storage/deck-store.js?v=__BUILD__";
import { isQuotaExceededError } from "./storage/quota.js?v=__BUILD__";
import { writeInkPreferences } from "./storage/ink-prefs.js?v=__BUILD__";
import { deleteDocumentCopies, onDocumentBackfillDone, scheduleDocumentBackfill } from "./storage/document-migration.js?v=__BUILD__";
import { bucketPanelOpen, closeBucketPanel, openBucketPanel, refreshBucketReport, runBucketAction, setBucketKeysChanged, setBucketSyncRunner } from "./storage/bucket-panel.js?v=__BUILD__";
import { closeStoragePanel, offloadStorageDocument, openStoragePanel, refreshStorageReport, runStorageAction, setBucketPanelOpener } from "./storage/storage-panel.js?v=__BUILD__";
import { applyAutoSyncInterval, autoSyncTick, schedulePostEditSync, setAutoSyncMinutes } from "./sync/auto-sync.js?v=__BUILD__";
import { updateDeckEmptyStatus } from "./sync/indicator.js?v=__BUILD__";
import { showNotesConflictModal } from "./sync/notes-conflict.js?v=__BUILD__";
import { reconcileAllDecks, syncAllDecksAndWait } from "./sync/reconcile.js?v=__BUILD__";
import { closeTopmostOverlay, initBackGesture } from "./ui/back-gesture.js?v=__BUILD__";
import { showAuthenticatedUI, showLibraryFailedScreen, showLoginScreen, showSetupScreen } from "./ui/boot-screens.js?v=__BUILD__";
import { applyChromeCollapse, hasStudyTextSelection, initImmersiveMode, isFocusModeActive, measureChromeHeights, setChromeCollapseHandler, setChromeFocusPinned, setChromeModesHandler, setFocusMode, syncChromeState, toggleImmersiveMode } from "./ui/chrome.js?v=__BUILD__";
import { DOC_SLOT_DOC, DOC_SLOT_NOTEBOOK, activeDocSlot, deckHasPdf, docSlotReadingPositionKey, documentSurfaceShown, onDocumentSurface } from "./documents/doc-slot.js?v=__BUILD__";
import { isCardsShown, isNotesShown } from "./ui/split-parts.js?v=__BUILD__";
import { onDocumentScrollers } from "./documents/doc-scrollers.js?v=__BUILD__";
import { captureDocumentSelection } from "./documents/pdf-selection.js?v=__BUILD__";
import { closeImportPanel, closeMyDecksPanel, editCurrentDeckCategory, editCurrentDeckTitle, openImportPanel, openMyDecksPanel } from "./ui/deck-header.js?v=__BUILD__";
import { addBlankCardAtCursor, cardEditActive, flushWorkingDeck, toggleEditMode } from "./ui/edit-mode.js?v=__BUILD__";
import { setAllCardsRefreshHook } from "./storage/deck-snapshot.js?v=__BUILD__";
import { setStatus, showConfirmModal, showPromptModal, showToast } from "./ui/feedback.js?v=__BUILD__";
import { closeHelpModal, helpBtn, helpModal, helpModalCloseBtn, helpModalCloseFootBtn, openHelpModal } from "./ui/help.js?v=__BUILD__";
import { initHome } from "./ui/home.js?v=__BUILD__";
import { openFileAtPart } from "./ui/home-stats.js?v=__BUILD__";
import { initShutdown } from "./ui/shutdown.js?v=__BUILD__";
import { signOutSafely } from "./ui/sign-out.js?v=__BUILD__";
import { goNavBack, recordNavHistory, refreshNavBack } from "./ui/nav-history.js?v=__BUILD__";
import { anyModalOpen, lockPageScroll, unlockPageScroll } from "./ui/overlays.js?v=__BUILD__";
import { chooseDeckCategory } from "./ui/pickers.js?v=__BUILD__";
import { detectStyleProfile, resetStyleProfile, setCanvasTypeChangedHook, trackKeyboardInset, wireStyleHost } from "./ui/style-settings.js?v=__BUILD__";
import { openSectionStyle, openSectionStyleFromPanel, setOpenAppStyleHandler, setSectionStyleSiblings, toggleSectionStyle } from "./ui/style-popover.js?v=__BUILD__";
import { styleCoarsePointerMedia, styleMobileMedia } from "./ui/style-tokens.js?v=__BUILD__";
import { setTheme, setThemeMenuOpen, setThemeRepaintHook } from "./ui/theme.js?v=__BUILD__";
import { openPractise } from "./quick-notes/practise.js?v=__BUILD__";
import { openWordOnBoard } from "./quick-notes/word-view.js?v=__BUILD__";
import { boardExport, handleWordPress, wordsOnBoard } from "./quick-notes/words-tab.js?v=__BUILD__";
import { openWordsExport } from "./quick-notes/words-export-dialog.js?v=__BUILD__";
import { sentenceAroundRange, sentenceAroundSelection } from "./dictionary/context.js?v=__BUILD__";
import { downloadWholeDictionary, refreshDictionaryRow, startDictionaryDownload } from "./dictionary/download.js?v=__BUILD__";
import { closeDictionary, openDictionary } from "./dictionary/popup.js?v=__BUILD__";
import { initSavedMarks } from "./dictionary/saved-marks.js?v=__BUILD__";
import { onDictionaryShowsChange } from "./dictionary/settings.js?v=__BUILD__";
import { onVoicesChange } from "./dictionary/speak.js?v=__BUILD__";
import { WEB_SEARCH_PREFIX_KEY, getWebSearchPrefix, openWebSearchFor, setWebSearchPrefix } from "./ui/web-search.js?v=__BUILD__";
import { mapOwnsEditPill, paintMapEditPill, showNotesMap, toggleMapReadMode } from "./notes/map-view.js?v=__BUILD__";
import { FOCUS_MODE_KEY, closeSplitPartsMenu, closeViewExportMenu, currentViewStyleScope, initSplitPartsFocus, paintViewExportMenu, paintViewStyleButton, runSplitPartsAction, setBlockEditFlushHook, setEditPillHook, setHandwritingViewHook, setMapViewHook, setSplitViewHook, repaintDocumentPart, setViewMode, setViewSwitchHook, switchToPreviousView, toggleSplitPartsMenu } from "./ui/view-mode.js?v=__BUILD__";
import { DOCUMENT_NOTE_HANDLERS, applyDocumentRecordChanges, documentHighlightById, documentHighlightNote, documentHighlights, flashDocumentRegion, initDocumentMarkMenu, repairDocumentHighlightQuads, repairDocumentHighlightText, setDocumentHighlightAdjust, setDocumentHighlightsWrittenHook, setDocumentShapeTextEditor } from "./documents/pdf-highlights.js?v=__BUILD__";
import { canAdjustDocumentHighlight, startDocumentHighlightAdjust } from "./documents/pdf-highlight-adjust.js?v=__BUILD__";
import { CANVAS_REF_ID, pdfRegionRefForRecord, pdfRegionRefMarkdown, remapCanvasRefs } from "./documents/pdf-region-embed.js?v=__BUILD__";
import { scheduleCanvasExtentFit, setCanvasGestureCheck, setCanvasPagesRemappedHook } from "./documents/notebook.js?v=__BUILD__";
import { setPageGrowSoonHook } from "./documents/page-grow-preview.js?v=__BUILD__";
import { setPageAreaCardMaker } from "./documents/region-card.js?v=__BUILD__";
import { setRegionResizeNotesSurface } from "./documents/pdf-region-resize.js?v=__BUILD__";
import { setPdfRegionGoToHandler } from "./documents/pdf-region-embed.js?v=__BUILD__";
import { setRegionBlockSource } from "./documents/pdf-region-marks.js?v=__BUILD__";
import { downloadRegionImage, downloadRegionPdf } from "./documents/pdf-region-download.js?v=__BUILD__";
import { closeDocumentToc, documentOutlineEntries, initDocumentOutlineFolding, isDocumentTocOpen, resolveOutlineEntryPage, toggleDocumentToc } from "./documents/pdf-outline.js?v=__BUILD__";
import { initDocumentLinks, prefetchDocumentPageLinks, resetDocumentLinks } from "./documents/pdf-links.js?v=__BUILD__";
import { initDocumentBookmarks } from "./documents/pdf-bookmarks.js?v=__BUILD__";
import { initDocumentOutlineDrag } from "./documents/pdf-outline-drag.js?v=__BUILD__";
import { activePdfId, deckPdfById, deckPdfs, PDF_PRIMARY_ID, withDeckPdfs } from "./documents/pdf-multi.js?v=__BUILD__";
import { openPdfMarginsDialog } from "./documents/pdf-margins.js?v=__BUILD__";
import { openMarkdownPdfDialog } from "./documents/md-pdf/dialog.js?v=__BUILD__";
import { removePdfFromDeck, renamePdf } from "./documents/pdf-multi-actions.js?v=__BUILD__";
import { closePdfPanel, initPdfSwitcher } from "./documents/pdf-switcher.js?v=__BUILD__";
import { currentPdfDocument, currentPdfPageCount, openDocumentSlot, documentFittedWidth, refreshBakedDocumentPages, fitDocumentToWidth, initDocumentCanvasRecovery, initDocumentPinchZoom, isDocumentFitWidth, openDocumentIsCurrent, openDocumentPdfId, noteSettledDocumentPosition, openDocumentView, reattachDocument, relayoutDocumentHoldingReader, repaintOpenDocumentPages, scheduleDocumentPositionSave, scrollToDocumentPage, refreshDocumentPaperForTheme, setDocumentAttachHandler, setDocumentCanvasRecoveredHook, setDocumentChromeMovedHook, setDocumentOpenedHook, noteBesideDocumentStale, setDocumentPagePaintedHook, setMarkdownPdfStartHandler, setNotebookStartHandler, setPageIndicatorUpdatedHook, setPaperChangedHook, switchToPdf, updatePageIndicator, zoomDocument, retryMissingDocumentOpen } from "./documents/pdf-view.js?v=__BUILD__";
import { adoptDocumentInk, canRedoInk, canUndoInk, copyInkSelection, cutInkSelection, duplicateInkSelection, hasInkClipboard, initDocumentInk, inkMarkImageMarkdown, inkMarkIsHighlight, inkSelectionCount, isInkMarkId, nudgeInkSelection, paintDocumentInk, pasteInkSelection, redoInk, repaintDocumentInk, setInkArmed, setInkChangedHandler, undoInk } from "./documents/pdf-ink.js?v=__BUILD__";
import { syncCanvasPagesPanel } from "./documents/canvas-pages-panel.js?v=__BUILD__";
import { addHandwritingBlock, addHandwritingImages, addHandwritingTextBlock, enterHandwritingView, initHandwritingRail, refreshHandwritingBoard, runHandwritingMenuAction, startHandwritingNotebook } from "./handwriting/board.js?v=__BUILD__";
import { cardItem, notesHighlightItemForMark, pdfHighlightItem, placeOnCanvas } from "./documents/canvas-feed.js?v=__BUILD__";
import { escapePlainMarkdown } from "./documents/canvas-sizing.js?v=__BUILD__";
import { openCanvasFeedDialog } from "./documents/canvas-feed-dialog.js?v=__BUILD__";
import { initCanvasDrop } from "./documents/canvas-drop.js?v=__BUILD__";
import { closeBlockStylePopover, isBlockStylePopoverOpen } from "./documents/block-style-bar.js?v=__BUILD__";
import { closeBlockActionsPopover, isBlockActionsPopoverOpen } from "./documents/block-actions-popover.js?v=__BUILD__";
import { blocksForPaper, buildStaticBlock, canRedoBlocks, setDiagramShapeIO, canUndoBlocks, commitBlockEdit, deleteBlock, duplicateBlock, editBlock, handleBlockPointerDown, isEditingBlock, liveBlockGesture, nudgeBlock, paintDocumentBlocks, pdfPointAt, redoBlocks, repaintDocumentBlocks, rerenderPaperDiagrams, restackBlock, selectBlock, selectedBlockId, setBlocksChangedHandler, undoBlocks } from "./documents/pdf-blocks.js?v=__BUILD__";
import { applyInkRailPreference, closeInkRailPopups, initInkRail, refreshInkRail, rehomeInkRail, setDocumentUndoHandlers } from "./ui/ink-rail.js?v=__BUILD__";
import { initDocumentShapes, repaintDocumentShapes, selectShape, setShapeCreatedHandler } from "./documents/pdf-shapes.js?v=__BUILD__";
import { deleteWithConnectors, initConnectors, isConnecting, scheduleConnectorRelink } from "./documents/pdf-connectors.js?v=__BUILD__";
import { clearPick, initCanvasSelection } from "./documents/canvas-selection.js?v=__BUILD__";
import { initCanvasDismiss, putCanvasThingsDown } from "./documents/canvas-dismiss.js?v=__BUILD__";
import { armBlockPlacement } from "./documents/block-place.js?v=__BUILD__";
import { applyViewOnlyClasses, documentViewOnly, setViewOnlyChangedHook } from "./documents/view-only.js?v=__BUILD__";
import { claimPagePaste, initPageClipboard } from "./documents/page-clipboard.js?v=__BUILD__";
import { initMiddlePan } from "./documents/middle-pan.js?v=__BUILD__";
import { initPagePointer, pagePointAtPointer } from "./documents/page-pointer.js?v=__BUILD__";
import { initGuides } from "./documents/pdf-guides.js?v=__BUILD__";
import { openPaperMenu } from "./documents/paper-menu.js?v=__BUILD__";
import { openShapeTextEditor } from "./documents/pdf-shape-text.js?v=__BUILD__";
import { initShapeStylePopover } from "./documents/pdf-shape-style-popover.js?v=__BUILD__";
import { buildStaticShapeText, forgetShapeTextDiagrams } from "./documents/pdf-shape-markdown.js?v=__BUILD__";
import { INK_NUDGE_STEP, INK_NUDGE_STEP_COARSE } from "./render/ink-engine.js?v=__BUILD__";

// Your own callouts (New callout… in the / menu), before anything is drawn:
// a `[!recipe]` in the first note on screen is drawn as yours, not as a note.
loadCustomCallouts();

// ── Which of the two undo rings on this surface Ctrl+Z means ───────────────
//
// A page of handwriting now has two: the pen's, and the blocks'. Each knows only
// its own history, so each would happily claim the key — and the reader would
// get whichever branch happened to be written first, which is how somebody ends
// up undoing a stroke they cannot see instead of the block they just deleted.
// The comment above the pen's own branch records that exact fault from the last
// time this surface grew a second claim on Ctrl+Z.
//
// So the two are ordered by what actually happened last. Both handlers already
// meet in this file, so this is the one place that can see both; and each ring
// still falls through when it is empty, so the key reaches the other one — and
// then the note and card stacks — rather than being swallowed by whichever moved
// last.
let lastDocumentEdit = "ink";

// Ctrl+Z (or ↶) on the surface: the blocks' ring when it moved last — or when
// the pen's has nothing to give — and the pen's otherwise. One function, so the
// bar's ↶ ↷ (setDocumentUndoHandlers, src/ui/ink-rail.js) and the keys can
// never disagree about which ring a press takes back. True when it did.
function undoDocumentSurface(wantRedo = false) {
  const blocksCan = wantRedo ? canRedoBlocks() : canUndoBlocks();
  const inkCan = wantRedo ? canRedoInk() : canUndoInk();
  if (blocksCan && (lastDocumentEdit === "blocks" || !inkCan)) {
    if (wantRedo) redoBlocks();
    else undoBlocks();
    return true;
  }
  if (!inkCan) return false;
  if (wantRedo) redoInk();
  else undoInk();
  return true;
}

function canUndoDocumentSurface(wantRedo = false) {
  return wantRedo ? (canRedoBlocks() || canRedoInk()) : (canUndoBlocks() || canUndoInk());
}

// Which way each arrow moves a lassoed selection, in model units before the step
// is applied. A table rather than four branches in the keydown handler, which is
// long enough already.
const INK_NUDGE_KEYS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
};
import { initDocumentRegionSelect, noteRegionDocumentOpened, setRegionSelect, toggleRegionSelect } from "./documents/pdf-region.js?v=__BUILD__";
import { paintPageNoteBadges, paintPdfPageNotesButton, readPdfPageNotesPreference, refreshPdfPageNotes, repaintPdfPageNotes, setDocumentNoteRevealHook, setPdfPageNotesFlag, togglePdfPageNotes } from "./documents/pdf-page-notes.js?v=__BUILD__";
import { initReadingRail, refreshReadingRail, refreshReadingRailModes } from "./ui/reading-rail.js?v=__BUILD__";
import { initTeleprompter, setTeleprompterChangedHook, teleprompterActive } from "./notes/teleprompter.js?v=__BUILD__";
import { initPdfTeleprompter, setPdfTeleprompterChangedHook } from "./documents/pdf-teleprompter.js?v=__BUILD__";
import { initScreenOrientation, setBeforeOrientationChangeHandler, setOrientationModesHandler, toggleLandscape } from "./ui/orientation.js?v=__BUILD__";
import { attachPdfToOpenDeck, reportPdfImportCrash } from "./import/pdf.js?v=__BUILD__";
import { flushActivity, initActivityLog, noteViewSwitch } from "./stats/activity.js?v=__BUILD__";
import { initReadingProgressToggles, noteDocumentProgress, noteNotesProgress, noteNotesScroll, onReadingRowPressed, toggleReadingProgressShown } from "./stats/reading-progress.js?v=__BUILD__";
import { flushReadingLog, setReadingLogSaveHook } from "./stats/reading-log-live.js?v=__BUILD__";
import { initReadingLogSync, pushReadingLogInBackground } from "./stats/reading-log-sync.js?v=__BUILD__";
import { openReadingLog } from "./stats/reading-log-sheet.js?v=__BUILD__";
import { pushReadingStatsInBackground } from "./stats/stats-sync.js?v=__BUILD__";

// The two index builders the contents drawer's Highlights half already uses.
// Imported HERE, not by the mark menu, which is reached from the document
// surface this module's own subtree imports — see setMarkMenuActions.

       // grid | folder | tree
 // tiles | list
         // Folder-view path


// ── Per-card sync bookkeeping ───────────────────────────────────────────────
// Deck-level last-write-wins used to be the whole conflict story: a pull
// replaced the local snapshot wholesale, so every card this device had changed
// while offline was destroyed — silently, unrecoverably — the moment another
// device touched the same deck afterwards. Two device-local fields on each
// snapshot card are what let the pull MERGE instead of overwrite:
//
//   dirty     — changed here and not yet confirmed present in the cloud
//   updatedAt — when this device last changed it
//
// Together they encode the sync base without storing a second full snapshot per
// deck (localStorage is already the binding constraint here — see
// isQuotaExceededError / deckAutosaveStorageFailed). Neither field is ever sent
// to the cloud; they describe this device's relationship to it.
//
// Snapshots written by older builds carry neither: a missing `dirty` reads as
// false and a missing `updatedAt` falls back to the deck's own timestamp, which
// reduces the merge to exactly the old take-the-cloud behaviour for decks that
// predate this change.


// ── Notes conflicts: reaching, and answering, one ──────────────────────────
// A conflict is a purely local condition — a stashed copy of the notes this
// device lost, sitting beside the deck under NOTES_CONFLICT_SUFFIX. The status
// pills (deckSyncStatus, setSyncIndicator) report it, and both now open the
// resolver below.
//
// They previously did not, and there was no other way in: the only "Restore my
// notes" button lived inside the post-sync report, which is built from the log
// of ONE reconcile. Running "Sync Now" again — exactly what the pill told the
// reader to do — found the deck already matching, logged nothing, and rendered
// no report at all, while a background sync's report only ever painted on the
// welcome screen and was gone on reload. So the pill said "notes conflict" and
// offered nothing, permanently. The stash was intact the whole time; it just
// had no door.


// Before anything reads one of the vendored globals. Returns false only when
// markdown itself is unavailable, in which case it has already put a message on
// screen naming the file — and carrying on would mean a blank app instead.
const bootLibrariesPresent = assertBootLibraries();

// GUARDED, and the guard is the point. This is module-scope code in the entry
// module: an absent `marked` here was a ReferenceError that stopped the whole
// 140-module graph from evaluating, so registerServiceWorker() and bootApp() at
// the bottom of this file never ran and the page stayed blank forever — with no
// worker registered, which meant the next load failed exactly the same way.
if (typeof marked !== "undefined") {
  marked.setOptions({
    breaks: true,
    gfm: true,
    mangle: false,
    headerIds: false
  });
}


 // confident: this is what the block is
 // …and the winner must beat the runner-up by this
 // plausible: one signal, uncontested


 // enough signal; keeps long blocks cheap


// Vendored, like the core grammar. The autoloader injects a <script> for a
// language the first time a code block uses it, so pointing this at the CDN
// meant syntax highlighting silently reached the network mid-render — and got
// nothing offline. tools/vendor-sync.mjs keeps this directory populated.
if (window.Prism?.plugins?.autoloader) {
  Prism.plugins.autoloader.languages_path = "vendor/prismjs-1.30.0/components/";
}


// (applyCurrentStyleSettings lived here. It was the "Apply" button's handler,
// and the button is gone: every control already applied live, so pressing it
// re-ran what had happened on the last keystroke. Its one distinct effect —
// the { force: true } re-fit — is now scheduleStyleRefit, off the edit path.)


// ── Unified deck access ────────────────────────────────────────────────────
// Every My Decks feature that needs full deck content (export, combined bulk
// load) goes through myDeckPayload so it behaves identically for on-device
// decks (offline included) and cloud-only decks: the local snapshot is
// preferred, the cloud is the fallback.


// ── Selection & bulk-action bar ────────────────────────────────────────────


// ── Category editing (works for local, synced, and cloud-only decks) ───────


// ── Rename (local library + immediate cloud rename when reachable) ─────────


// ── Exports (single deck, selected decks, everything) ──────────────────────


// ══════════════════════════════════════════════════════════════════════════
// Library Backup (.recall) + Safe Restore
//
// Backup packs every deck (cards, statuses, notes, category, timestamps) into a
// versioned, self-describing zip. Restore reads that archive (or a legacy JSON
// bundle), diffs each deck against the CURRENT device state without writing
// anything, shows a preview, and only on confirm applies an additive merge:
// it adds missing decks/cards and applies backup edits, but NEVER deletes a
// local-only deck or card. A full safety backup is auto-downloaded first.
// Reuses deckPayloadSnapshot / calculateSyncDiff / syncTextChanged / the local
// library index+snapshot model so the on-disk format is unchanged.
// ══════════════════════════════════════════════════════════════════════════


// ── Bulk actions ───────────────────────────────────────────────────────────


// ── Rows ───────────────────────────────────────────────────────────────────


 // node -> run(batch)
 // scroll root -> IntersectionObserver
 // live nodes with queued work, for flushing
 // came into view, not yet run — see drainReadyDeferredWork


 // view -> { generation, source, blocks: [{key, nodes}] }
 // view -> number, so a superseded render can bail

 // container -> rAF id


// ── No editor guides ───────────────────────────────────────────────────────
//
// The raw editor draws NOTHING over the text. A "typewriter" pair of marks used
// to live here — a dashed hairline on notesReadingLineOffset and a tinted band
// on the caret's row — and both are gone. The band had to be re-measured against
// the highlight mirror on every frame of every scroll, which is what made long
// notes stutter; the hairline was cheap but read as a stray rule across the
// page, pinned to an arbitrary height, with nothing to explain it.
//
// notesReadingLineOffset itself stays. It is arithmetic, not a mark: every jump
// still targets that line and every scroll sampler still reads from it, so a
// raw<->rendered round trip lands where you left. It is simply invisible again.


el.notesView?.addEventListener("scroll", () => {
  // The teleprompter's own frames: it does this measuring itself, four times a
  // second from its watch, rather than on every frame it moves the text — a
  // frame that measures as well as scrolls is one that can come late, and a
  // late frame is a hitch in the moving text (src/notes/teleprompter.js).
  if (notesAutoScrolling()) return;
  // Where the reader is, kept for a rotation or a resize to put them back to
  // (src/notes/resize-hold.js). Ahead of the programmatic test below on
  // purpose: a resume landing or a jump puts the reader somewhere too.
  scheduleSettledNotesCapture();
  // The reading-progress row follows every frame of the scroll — one scrollTop
  // read, batched to the frame (src/stats/reading-progress.js). Ahead of the
  // programmatic test too: after a contents jump the reader IS somewhere else.
  noteNotesScroll();
  // A scroll the app performed itself (the raw<->rendered restore, a TOC jump)
  // is not the reader moving, and re-deriving an anchor from it would just
  // re-measure the position we were asked to go to.
  if (isProgrammaticNotesScroll()) return;
  scheduleReadingAnchorCapture();
}, { passive: true });

// Purely observational — never preventDefault, never touch scrollTop here.
// Lets settleNotesPin and convergeNotesScroll (src/notes/notes-view.js,
// src/notes/anchors.js) know a wheel/trackpad gesture is live so their
// drift-correction loops stand down instead of fighting it.
el.notesView?.addEventListener("wheel", () => {
  noteWheelActivity();
}, { passive: true });

el.notesView?.addEventListener("click", (event) => {
  // >= 3, not === 3, matching the card faces: a fast fourth click is still a
  // "jump me to this text" gesture, and an exact test made it silently do
  // nothing.
  if (event.detail < 3 || isNotesEditing()) return;
  if (event.target.closest("button, a")) return;
  // Not under the teleprompter. On a phone a reader stops it, flicks and taps
  // again in quick succession, and three of those taps are a triple click: the
  // raw editor opened, which ends the teleprompter and drops the reader at the
  // top of the note — "touch and scroll takes me back to normal Notes". ✎ and
  // Ctrl+E are still the way into the editor from there.
  if (teleprompterActive()) return;
  // ?? the reading-line resolver, not a bare null: an unmatchable click point
  // (a widget, a phrase the snippet search can't place) would otherwise open the
  // editor at offset 0, which is the same "took me to the top of the note"
  // failure the toggle had.
  const at = findRawOffsetForRenderedPoint(el.notesView, state.notes, event.clientX, event.clientY);
  enterNotesEditing(at ?? rawOffsetForCurrentNotesScroll());
});


// Live editing is fetched the first time it opens; reaching for ✎ starts the
// download, so the press usually finds it already here.
el.editNotesBtn?.addEventListener("pointerenter", preloadLiveEditing, { passive: true });
el.editNotesBtn?.addEventListener("focus", preloadLiveEditing);
el.editNotesBtn?.addEventListener("touchstart", preloadLiveEditing, { passive: true });

el.editNotesBtn?.addEventListener("click", () => {
  // While the Map is the part in focus, the pill is the Map's: 👁 reads it, ✎
  // arranges it (src/notes/map-view.js). The Notes' editor is not opened.
  if (mapOwnsEditPill()) {
    toggleMapReadMode();
    return;
  }
  if (isNotesEditing()) commitNotesEditIfActive();
  else enterNotesEditing(rawOffsetForCurrentNotesScroll());
});

el.bookmarkGoBtn?.addEventListener("click", () => goToBookmark());

el.notesEdit?.addEventListener("input", () => {
  // ── Only while the editor is really open ─────────────────────────────────
  //
  // An `input` event is not proof that the reader typed. replaceInTextarea
  // (src/images/upload.js) dispatches one when an upload finishes, and it holds
  // the textarea across the await — so an upload that landed after the editor
  // closed published a value nobody had looked at since, over the top of
  // whatever had been done in the rendered view in the meantime. Every
  // rendered-view edit made in that window — a highlight, another image, a
  // deletion — was lost, and then autosaved.
  if (!isNotesEditing()) return;
  // Through sourceFromRawEditor, never straight across. The textarea holds the
  // note's BODY — the highlight-notes block is sliced off it when the editor
  // opens (see src/notes/notes-edit-split.js) — so a bare assignment here would
  // delete every highlight note in the deck on the first keystroke.
  state.notes = sourceFromRawEditor(el.notesEdit.value);
  // Before anything else reacts to the new text. recordNotesTyping is told what
  // the note BECAME; it keeps the previous value itself, because a keystroke can
  // only ever report the result. Consecutive keystrokes coalesce into one undo
  // step, and an action that already pushed its own snapshot is not folded in.
  recordNotesTyping(state.notes);
  // Typing edits the note you're already in — it doesn't open a new one. Kept
  // in step here so leaving the editor for the cards and coming back doesn't
  // read as "different note" and throw away your place.
  setNotesScrolledSource(state.notes);
  // The drawer's "Export Notes…" row used to be disabled here while the note
  // was empty. That row is gone (its menu duplicated VIEW_EXPORT_MENUS.notes),
  // and the ⇓ that replaced it is not disabled per-keystroke on purpose: it
  // carries every view's exports, so greying it out for an empty NOTE would
  // also take the cards and the document with it.
  // Writing at the end of the note must not push what you just typed off the
  // bottom of the box. See keepNotesCaretVisible.
  scheduleNotesCaretCheck();
  // The contents lists the textarea's own headings while it is open.
  markNotesTocDirtyFromEditor();
  scheduleDeckAutosave();
});

el.notesEdit?.addEventListener("keyup", () => scheduleNotesCaretCheck());
// No caret check here: a click adds no text, so it cannot be what pushed the
// caret under the bottom edge. (There is deliberately no `scroll` listener on
// the editor either — see scheduleNotesCaretCheck.)
el.notesEdit?.addEventListener("focus", () => scheduleNotesCaretCheck());

// The [[ picker (src/notes/link-picker.js) and the / menu
// (src/notes/slash-menu.js), in that order: the picker decides first, so the
// two never open together. After the listener above, which is what puts the
// text just typed into state.notes for a "[[#" to list its headings from.
installNoteLinkPicker(el.notesEdit);
installSlashMenu(el.notesEdit);

// One of your callouts made, changed or deleted — here, in another tab or on
// another device: what is on screen is drawn again with it. The rendered
// blocks are cached by their Markdown, which has not changed, so the cache goes.
onCustomCalloutsChanged(() => {
  invalidateRenderedBlockCache();
  if (isNotesShown()) renderNotesViewPinned();
  refreshLiveDecorations();
});
installCalloutSync();

el.viewModeToggle?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-view-mode]");
  if (button) setViewMode(button.dataset.viewMode, { deferRender: true });
});

// (No drawer listener for the notes view: the Cards / Notes / Highlights toggle
// above is the only way in, and it's always on screen when a deck is loaded.)


 // px of downward travel before folding away
 // px back up before it returns — deliberately
 // within this much of the top, always show
 // the CSS collapse transition (220ms) plus a
                              // couple of frames. Was 320 with a comment
                              // claiming it matched — 100ms of extra dead time
                              // in which a genuine upward flick right after a
                              // toggle was thrown away.


try {
  setChromeFocusPinned(localStorage.getItem(FOCUS_MODE_KEY) === "1");
} catch (_) {
  setChromeFocusPinned(false);
}

// ...and the Document surface's counterpart. Its own key, deliberately: whether
// a reader wants a paper's annotations printed under its pages is a different
// question from whether they want a note's printed in its paragraphs, and one
// preference answering both would get one of them wrong.
setPdfPageNotesFlag(readPdfPageNotesPreference());

// ── Measuring what the collapse actually has to travel ─────────────────────
// The CSS animates `max-height` (not `height`) because the appbar's natural
// height depends on how many lines the deck title wraps to — there is no fixed
// value to animate from. That was implemented as a hard-coded 300px, and it is
// the reason focus mode never felt seamless: the real appbar is ~45-70px tall,
// so a 300px→0 tween spends roughly its first 80% shrinking a box that is
// still taller than its own content. Nothing moves, then everything moves at
// once in the last few frames — a stall followed by a snap, on both the way in
// and the way out.
//
// So measure it. The observer below publishes the live heights as custom
// properties, which the CSS clamps the two bars with.
//
// The fold no longer animates at all (styles/67-focus-fold.css — a tween of a
// layout property re-laid out the note on every frame), and that moved one
// thing here: the measurement is taken a frame LATER than the resize that
// prompted it. Publishing --appbar-h changes the appbar's own max-height, so it
// can resize the very box being observed. While that change was eased over
// 220ms the box moved on later frames; with no transition it moves inside this
// callback, and a ResizeObserver whose callback resizes what it observes is
// what "ResizeObserver loop completed with undelivered notifications" reports —
// to window.onerror, where every check that asserts "nothing threw" reads it.
// Deferred to the next frame, the new size is simply the next observation.
let chromeMeasureFrame = 0;

if (typeof ResizeObserver === "function") {
  const chromeSizeObserver = new ResizeObserver(() => {
    if (chromeMeasureFrame) return;
    chromeMeasureFrame = requestAnimationFrame(() => {
      chromeMeasureFrame = 0;
      measureChromeHeights();
    });
  });
  const appbarEl = document.querySelector(".appbar");
  if (appbarEl) chromeSizeObserver.observe(appbarEl);
  // The ROW, matching what readChromeHeights measures. The row also holds the
  // TOC button, the edit pill and the ⋯ menu, and those show and hide per view
  // WITHOUT resizing the tabs inside — so observing only the toggle left
  // --view-toggle-h stale, and .view-mode-row's `max-height: var(--view-toggle-h)`
  // then clipped its own contents.
  const viewModeRow = document.getElementById("viewModeRow");
  if (viewModeRow) chromeSizeObserver.observe(viewModeRow);
  else if (el.viewModeToggle) chromeSizeObserver.observe(el.viewModeToggle);
}


el.focusModeBtn?.addEventListener("click", () => setFocusMode(!isFocusModeActive()));

// A click, not a pointerdown: requestFullscreen needs a user gesture and a
// click IS one, while none of the pill's "don't destroy the selection" reasons
// apply to a button in the ⋯ menu.
el.immersiveModeBtn?.addEventListener("click", () => toggleImmersiveMode());
initImmersiveMode();

// Landscape ⇄ portrait, for a reader who keeps the phone's auto-rotate off.
// Also a click for the gesture: in a browser tab the lock needs full screen,
// and full screen needs the press. See src/ui/orientation.js.
el.rotateScreenBtn?.addEventListener("click", () => { toggleLandscape(); });
initScreenOrientation();

// Restore a remembered focus-mode pin before the first paint, then arm the CSS
// transitions a frame later — otherwise every launch in focus mode would open
// with the header up and visibly fold it away.
applyChromeCollapse();
requestAnimationFrame(() => document.body.classList.add("chrome-ready"));


el.notesTocBtn?.addEventListener("click", toggleNotesToc);
el.notesTocCloseBtn?.addEventListener("click", closeNotesToc);

el.notesTocList?.addEventListener("click", (event) => {
  const link = event.target.closest(".notes-toc-link");
  if (!link) return;
  event.preventDefault();
  const index = Number(link.dataset.tocIndex);
  // In raw/edit mode the rendered view is hidden — scroll the textarea instead.
  if (isNotesEditing()) {
    // By slug when the row's heading is still in the textarea: a row pressed
    // inside the pause before a rebuild (markNotesTocDirtyFromEditor) was
    // numbered against the text as it was a keystroke ago.
    const slug = (link.getAttribute("href") || "").slice(1);
    const bySlug = slug ? rawNotesHeadings().findIndex((heading) => heading.id === slug) : -1;
    scrollNotesEditToHeadingIndex(bySlug === -1 ? index : bySlug);
  } else {
    // Built if it is stale, before the index is used to address it. A render
    // that landed while the drawer was open only MARKS the list dirty and
    // rebuilds a frame later (scheduleNotesTocRebuild), so a press inside that
    // frame was reading row N of the previous note's list.
    ensureNotesTocBuilt();
    const heading = notesTocHeadings[index];
    // The flash waits for the jump: on a viewport-built note the heading's
    // element does not exist until scrollNotesHeadingIntoView has built its
    // span, so flashing first would flash nothing. It flashes whatever the jump
    // ACTUALLY landed on — a re-render mid-jump replaces the descriptor, and
    // flashing the one captured here would light an element that is gone.
    Promise.resolve(scrollNotesHeadingIntoView(heading)).then((landed) => flashNotesHeading(landed || heading));
  }
  // Only when the drawer overlays the notes: it has to step out of the way to
  // show you what you just jumped to. When it pushes instead, the destination
  // is already fully visible and closing would throw away the contents list
  // you are working through.
  if (!tocPushesNotes()) closeNotesToc();
});

// The raw editor scrolls itself rather than #notesView, and the open contents
// follows it the same way. Gated before any frame is spent, like the listener
// below — the drawer is closed for almost all typing.
el.notesEdit?.addEventListener(
  "scroll",
  () => {
    if (!isNotesTocOpen() || notesTocScrollFrame) return;
    setNotesTocScrollFrame(requestAnimationFrame(() => {
      setNotesTocScrollFrame(0);
      updateNotesTocActive();
    }));
  },
  { passive: true }
);

el.notesView?.addEventListener(
  "scroll",
  () => {
    // Checked here as well as inside updateNotesTocActive so a closed drawer
    // doesn't even cost a scheduled frame — which is the state it is in for
    // almost all reading.
    if (!isNotesTocOpen()) return;
    if (notesTocScrollFrame) return;
    setNotesTocScrollFrame(requestAnimationFrame(() => {
      setNotesTocScrollFrame(0);
      updateNotesTocActive();
    }));
  },
  { passive: true }
);

// No private Escape listener for the TOC drawer: it is an entry in
// OVERLAY_LAYERS, which gives it the one global Escape handler in correct
// stack order plus the hardware Back key. Click-outside stays local, since
// that is genuinely this drawer's own behaviour and not part of any stack.

// Clicking anywhere outside the open drawer (including the notes themselves)
// dismisses the TOC. The toggle button is excluded so its own click still
// toggles rather than close-then-reopen.
//
// Only while the drawer OVERLAYS the notes, though. Once it pushes them aside
// it is covering nothing, and dismiss-on-outside-click would mean that clicking
// into the notes to read — the entire reason you opened the contents — shut the
// contents. Use the ☰ or ✕ to close it there.
document.addEventListener("pointerdown", (event) => {
  if (!el.notesTocDrawer?.classList.contains("is-open")) return;
  if (tocPushesNotes()) return;
  if (el.notesTocDrawer.contains(event.target)) return;
  if (el.notesTocBtn?.contains(event.target)) return;
  closeNotesToc();
});

// ── Select text in notes OR a card (rendered OR raw) → make a flashcard ──
// Highlighting text/images in the notes preview, a card's question/answer
// preview, or a text range in any of their raw markdown editors, floats a
// "+ Make card · N words" pill next to the selection; tapping it opens the
// frame-card modal where the captured selection (serialized back to
// markdown, so images and math survive) is previewed as the ANSWER and the
// user frames the question.
// Works offline — the new card syncs with the normal flow.


// ── Card ⇄ Notes linking ───────────────────────────────────────────────────
// A card distilled from a notes selection remembers where it came from
// (captureNotesAnchor at creation time), and offers a "Go to notes" button
// that switches to the notes view and scrolls/flashes that exact spot
// (jumpToNoteForCurrentCard). The link survives note edits and cloud round-
// trips: an explicit anchor is stored on the card when possible, and cards
// that lost it (e.g. reloaded from a pre-feature cloud row) fall back to
// matching their answer text against the current notes.


 // offset of the "[[" that opened it, or -1


// ── Clicking a reference ────────────────────────────────────────────────────
// Coexists with the triple-click-to-edit handler on the same element: that one
// already ignores anything inside an <a>, and this one ignores everything that
// isn't one.
el.notesView?.addEventListener("click", (event) => {
  const noteLink = event.target.closest?.("a.note-link");
  if (noteLink) {
    event.preventDefault();
    followNoteLink(noteLink);
    return;
  }
  // In-page anchors. enhanceRenderedMarkdown no longer forces these to open in
  // a new tab, so something has to actually perform the jump.
  const inPage = event.target.closest?.('a[href^="#"]');
  if (inPage) {
    event.preventDefault();
    revealNoteHeading(decodeURIComponent(inPage.getAttribute("href").slice(1)));
  }
});

// Keyboard equivalent — these anchors have no href, so Enter does nothing on
// its own.
el.notesView?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const noteLink = event.target.closest?.("a.note-link");
  if (!noteLink) return;
  event.preventDefault();
  followNoteLink(noteLink);
});

// noteSelectionChanged first, and NOT inside the debounce: it stamps the "still
// moving" clock and frees the containment under the selection, both of which
// have to be in place before the next drag frame. scheduleNotesSelectionCheck is
// the thing being deferred; this is the thing that decides how long for.
document.addEventListener("selectionchange", () => {
  noteSelectionChanged();
  scheduleNotesSelectionCheck();
});

// ── The selection GESTURE, so the pill can wait for it to finish ───────────
//
// Registered on the document with capture, because a drag routinely leaves the
// element it started in (that is what auto-scrolling to extend a selection IS),
// and pointercancel is as much an ending as pointerup — a touch taken over by
// the scroller never sends pointerup at all, and without it the pill would stay
// suppressed until the next gesture.
//
// A press on the pill itself is not a selection gesture: those handlers
// preventDefault precisely so the selection survives, and treating one as the
// start of a drag would hide the bar the user is reaching for.
document.addEventListener("pointerdown", (event) => {
  if (event.target?.closest?.(".selection-float")) return;
  beginSelectionGesture();
}, { capture: true, passive: true });

["pointerup", "pointercancel"].forEach((type) => {
  document.addEventListener(type, endSelectionGesture, { capture: true, passive: true });
});

// A drag released outside the window never delivers pointerup to the document.
window.addEventListener("blur", endSelectionGesture);

// Pay back a question refit that fitLiveQuestion skipped to avoid reflowing text
// out from under a live selection — once the reader has let go. A press that
// starts the NEXT drag collapses the old selection first, and paying back on
// that collapse refit the question two frames into the new drag: the text was
// re-measured under the pointer while it was being selected, and on the CI
// runner's fonts a mouse drag across a card's words then selected nothing at
// all. The release pays it back instead.
document.addEventListener("selectionchange", () => {
  if (questionFitDeferredBySelection && !hasStudyTextSelection() && !selectionGestureIsLive()) scheduleLiveQuestionFit();
});

["pointerup", "pointercancel"].forEach((type) => {
  document.addEventListener(type, () => {
    if (questionFitDeferredBySelection && !hasStudyTextSelection()) scheduleLiveQuestionFit();
  }, { passive: true });
});


// <textarea> selections don't fire the document "selectionchange" event
// reliably across browsers, so raw/edit mode is covered separately via
// direct mouse/keyboard selection events on each editor itself.
[el.notesEdit, el.questionEdit, el.answerEdit].forEach((edit) => {
  edit?.addEventListener("mouseup", scheduleNotesSelectionCheck);
  edit?.addEventListener("keyup", scheduleNotesSelectionCheck);
  edit?.addEventListener("select", scheduleNotesSelectionCheck);
  edit?.addEventListener("scroll", hideNotesSelectionButtonUnlessPinned, { passive: true });
});

// Every button on the floating pill preventDefaults its own pointerdown, for
// the reason each of them repeats below: reading the selection is the whole
// point, and letting the press through dissolves it. The pill ITSELF did not —
// so a press that landed on its padding, on a gap between two buttons, or on
// the colour menu's own chrome went through to the notes underneath, dropped a
// caret there, and threw away the selection the pill was floating there to act
// on. Measured: pressing 4px inside the pill's corner replaced a 280-character
// selection with a different 54-character one.
//
// preventDefault only, and no stopPropagation: the buttons stop the event
// themselves, so this listener never runs for them — it exists purely for the
// gaps between them, and must not get in the way of anything reaching them.
//
// BOTH events, and mousedown is the one that does the work. Cancelling
// pointerdown does not stop Chrome placing a caret and dropping the selection
// (measured: the pill still ate a live selection with a pointerdown-only
// guard) — that default belongs to mousedown. pointerdown is kept for the
// touch path, where the compatibility mousedown arrives late or not at all.
["pointerdown", "mousedown"].forEach((type) => {
  el.selectionFloat?.addEventListener(type, (event) => {
    event.preventDefault();
  });
});

el.makeCardFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  // preventDefault keeps the selection from dissolving mid-tap.
  event.preventDefault();
  event.stopPropagation();
  const text = el.makeCardFromSelectionBtn.dataset.selectionText || "";
  // Capture the note anchor while the selection is still live, before we clear it.
  const anchor = captureNotesAnchor();
  hideNotesSelectionButton();
  window.getSelection()?.removeAllRanges();
  createCardFromNotesSelection(text, anchor);
});


// The floater's cloze button: hide the selection as a fill-in-the-blank, in
// place. Works whether the selection is in a rendered view or the raw editor.
el.makeClozeFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const target = pillActionTarget();
  if (target?.kind === "rendered") {
    makeClozeFromSelection(renderTargetConfig(target.name), target.sel);
  } else if (target?.kind === "editing") {
    clozeTextareaSelection(target.target);
  }
  hideNotesSelectionButton();
});

// The floater's ✎: the selection as a Block at the end of the Canvas — the
// Notes' as markdown, a PDF's words as they are (src/documents/canvas-feed.js).
el.canvasFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const capture = ensurePillSelectionCapture();
  const fromPdf = capture?.targetName === "document";
  const text = fromPdf ? escapePlainMarkdown(capture?.markdown || "") : (currentNotesSelectionMarkdown() || capture?.markdown || "");
  hideNotesSelectionButton();
  window.getSelection()?.removeAllRanges();
  if (!String(text).trim()) return;
  placeOnCanvas([{ kind: "text", md: String(text).trim(), from: "" }]);
});

// The Notes' ⋯ → Highlights to the Canvas…, the Cards' To the Canvas, and a
// card's ⠿ grip pressed rather than dragged (src/documents/canvas-feed-dialog.js).
el.notesToCanvasBtn?.addEventListener("click", () => openCanvasFeedDialog("notes"));
el.cardsToCanvasBtn?.addEventListener("click", () => openCanvasFeedDialog("cards"));
el.cardCanvasGripBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  const card = state.cards?.[state.current];
  const item = card ? cardItem(card.id) : null;
  if (item) placeOnCanvas([item]);
});
initCanvasDrop();

// The floater's quick-note button: pin the selection to the quick_notes deck —
// same destination as the render-toolbar 📌 and the raw-editor toolbar button.
el.pinQuickNoteFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  // preventDefault keeps the selection alive so we can read its markdown + anchor.
  event.preventDefault();
  event.stopPropagation();
  const text = currentNotesSelectionMarkdown() || pillSelectionCapture?.markdown || "";
  // Capture the source location (deck + note offset) while the selection is
  // still live, so the pinned card can offer a "Go to notes" jump back.
  const anchor = captureSourceAnchor();
  const button = el.pinQuickNoteFromSelectionBtn;
  hideNotesSelectionButton();
  window.getSelection()?.removeAllRanges();
  saveQuickNote(text, button, anchor);
});


// The floater's highlight button: mark the selection with the shared last-used
// swatch. Works on every face (notes, question, answer) in BOTH modes —
// rendered via the source-search driver, raw via the textarea wrap above.
el.highlightSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  applyPillHighlight(renderFormatDefaults.highlight);
});


// ── Highlight it, and write on it, in one press ─────────────────────────────
//
// The same verb as the swatch beside it, plus the step that used to cost two
// more gestures: marking a passage and then annotating it meant highlight → tap
// the mark to raise its menu → "Add a note". The middle gesture existed only
// because the note editor had to be told WHICH mark, and while the selection is
// still standing that is a thing the bar already knows.
//
// Joined here rather than inside applyPillHighlight for the reason its own
// comment gives: the ordinal lookup lives in notes/anchors.js and the paper's
// note handlers live in src/documents/, and neither module may be reached from
// src/format/. This file already imports both, exactly as it does for
// setHighlightBadgeHandler.
el.highlightAnnotateSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const made = applyPillHighlight(renderFormatDefaults.highlight, { keepExisting: true });
  if (!made) return;
  if (made.surface === "document") {
    // No rect to anchor against: the selection that named this highlight is
    // gone by now (applyPillHighlight drops it so the colour is visible), and
    // the quads are on a page that may still be laying out. The popup centres
    // itself when it has nowhere to point — the same fallback a badge press
    // from an unrendered page already relies on.
    openHighlightNoteEditor(made.id, null, documentHighlightNote(made.id), DOCUMENT_NOTE_HANDLERS);
    return;
  }
  // Notes. The mark's ORDINAL, counted off the source the highlight was just
  // written into — not its position among the <mark>s on screen, which on a
  // note built as it is read is a different number (see sourceMarkIndexFor).
  const markOffsets = markOpenOffsets(made.source);
  const markIndex = markOffsets.indexOf(made.idx);
  if (markIndex === -1) return;
  // ...and the element for it, so the popup opens over the words rather than in
  // the middle of the screen. noteMarkNode builds the span holding it on a
  // lazily rendered note, which is what makes this work on a book.
  //
  // In a microtask: applyPillHighlight has just re-rendered the surface through
  // renderNotesViewPinned, and the node cannot be found until that has landed.
  queueMicrotask(() => {
    const mark = noteMarkNode({ markIndex, markCount: markOffsets.length });
    openHighlightNoteEditor(markIndex, mark?.getBoundingClientRect() || null, "");
  });
});

el.highlightSelectionMenuBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  buildPillHighlightMenu();
  refreshPillHighlightMenu();
  refreshPillHighlightSwatch();
  const willOpen = el.highlightSelectionMenu.hidden;
  // One menu at a time: on a phone the two open in the same place.
  closeAllRenderMenus();
  el.highlightSelectionMenu.hidden = !willOpen;
  el.highlightSelectionMenuBtn.setAttribute("aria-expanded", String(willOpen));
  if (willOpen) placeTouchBarMenu();
});

el.highlightSelectionMenu?.addEventListener("pointerdown", (event) => {
  // On a PDF: how to mark the words, and the pen's colours. See
  // buildPillHighlightMenu.
  const styleBtn = event.target.closest("[data-pill-style]");
  const hexBtn = event.target.closest("[data-pill-hex]");
  if (styleBtn || hexBtn) {
    event.preventDefault();
    event.stopPropagation();
    if (styleBtn) applyPillMarkStyle(styleBtn.dataset.pillStyle);
    else applyPillMarkHex(hexBtn.dataset.pillHex);
    return;
  }
  const btn = event.target.closest("[data-pill-highlight]");
  if (!btn) return;
  event.preventDefault();
  event.stopPropagation();
  const value = btn.dataset.pillHighlight;
  // "clear" is an action, not a default — setRenderDefault ignores it, and
  // highlightToggleInSource reads it as "strip the marks off this selection".
  setRenderDefault("highlight", value);
  // One of the four puts aside a colour of the reader's own on a PDF.
  if (value !== "clear") writeInkPreferences({ markHex: null });
  applyPillHighlight(value, value === "clear" ? {} : { hex: null });
});

// A colour of the reader's own, from the picker on the third row. `change`,
// not `input`: one mark per choice, not one per step of a drag.
el.highlightSelectionMenu?.addEventListener("change", (event) => {
  const input = event.target.closest("[data-pill-custom]");
  if (input) applyPillMarkHex(input.value);
});

// The floater's eraser button: delete the selection from the source — every
// face, both modes (rendered via eraseNotesSelection's locate-then-splice,
// raw via a plain textarea splice).
el.eraseNotesSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const target = pillActionTarget();
  if (target?.kind === "rendered") {
    eraseNotesSelection(renderTargetConfig(target.name), target.sel);
  } else if (target?.kind === "editing") {
    eraseTextareaSelection(target.target);
  }
  hideNotesSelectionButton();
});


// The ⋯ disclosure that used to reveal the formatting row on the bottom-pinned
// phone bar is gone, and with it this handler. It was shown ONLY on a phone —
// so the one place with the least room to spare was the one place where bold
// cost two taps and the second one had to land on a 34px target that had just
// appeared. The bar carries all five groups at every width now; see the
// .sel-group wrappers in index.html.


el.extractNoteFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  // pointerdown, not click: a click would have already destroyed the selection
  // this reads. Same reason as every other button in this strip.
  event.preventDefault();
  event.stopPropagation();
  extractSelectionToNote();
});

// The selected passage of Notes, as markdown, into Markdown → PDF
// (src/documents/md-pdf/dialog.js) — the markdown the pill already captured
// for "Make a card", so a heading, a list or a formula arrives as written.
el.pdfFromSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const markdown = String(ensurePillSelectionCapture()?.markdown || "").trim();
  if (!markdown) {
    showToast("Select some of your Notes first");
    return;
  }
  hideNotesSelectionButton();
  openMarkdownPdfDialog({ mode: "new", source: markdown, title: state.deckTitle || "" });
});

// ── The three that replace the platform's own selection bar ────────────────
//
// src/notes/touch-selection.js suppresses Android's long-press-to-select
// outright, and with it the Copy / Share / Select all / Web search bar that
// used to come with it. Taking the gesture over without offering these back
// would mean a phone reader could no longer copy a sentence out of a note —
// a straight regression, and the reason they live here rather than being left
// for later.
//
// All three read PLAIN TEXT (currentSelectionPlainText), not the markdown every
// other button in this strip works from: a web search for `**bold**` finds
// nothing, and nobody shares a sentence wanting the asterisks. Each takes the
// same pointerdown + preventDefault as its neighbours, for the same reason —
// letting the press through would dissolve the selection being acted on.
// Copy, and the reason it is not one line.
//
// The async clipboard API needs a secure context and a user gesture. The press
// IS the gesture, but a file:// open or an insecure LAN host is not a secure
// context, and both are normal ways to run this app. execCommand("copy") is
// deprecated and still the only thing that works there.
//
// A function rather than a closure inside the button's handler, because there
// are two callers now: this button, and the mark menu's "Copy" row — which
// copies a highlight nobody has selected, and would otherwise have needed its
// own copy of the fallback and its own way of getting it subtly wrong.
// `successMessage` lets a caller say WHAT was copied when the words alone would
// not tell the reader what to do with it — "Copy location" copies a reference,
// not the passage.
function copyTextToClipboard(text, successMessage = "Copied") {
  const value = String(text || "");
  if (!value) return;
  const fallback = () => {
    const scratch = document.createElement("textarea");
    scratch.value = value;
    scratch.setAttribute("readonly", "");
    scratch.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(scratch);
    scratch.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    scratch.remove();
    showToast(ok ? successMessage : "Couldn't copy — your browser refused clipboard access.", ok ? "success" : "error");
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(value).then(() => showToast(successMessage), fallback);
  } else {
    fallback();
  }
}

// The mark menu's "Save as image" / "Save as PDF" on a region. Each says for
// itself what it saved; this only catches what neither expected.
function saveRegionFile(entry, save) {
  const record = documentHighlightById(entry?.locator?.highlightId);
  if (record?.kind !== "area") {
    showToast("Couldn't work out where this region is", "error");
    return;
  }
  save(record).catch((error) => {
    console.warn("Could not save a PDF region", error);
    showToast("Couldn't save this region", "error");
  });
}

el.copySelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const text = currentSelectionPlainText();
  if (!text) {
    showToast("Select some text first, then tap copy.", "error");
    return;
  }
  copyTextToClipboard(text);
  dismissSelectionAfterUse();
});

// Named for the reason copyTextToClipboard above is: there are two callers now,
// the pill button below and the mark menu's own row, and a highlight nobody has
// selected would otherwise have needed its own copy of the AbortError rule and
// its own way of getting it subtly wrong.
function shareText(text) {
  const value = String(text || "");
  if (!value) return;
  // AbortError is the reader dismissing the share sheet, which is not a failure
  // and must not raise a toast saying it was.
  navigator.share?.({ text: value }).catch((error) => {
    if (error?.name !== "AbortError") showToast("Couldn't open the share sheet.", "error");
  });
}

el.shareSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const text = currentSelectionPlainText();
  if (!text) {
    showToast("Select some text first, then tap share.", "error");
    return;
  }
  shareText(text);
  dismissSelectionAfterUse();
});

// The dictionary. Everything the card needs is taken before the selection goes:
// where the word is, the sentence round it, and the way back to it, which Save
// word keeps with the word.
el.lookupSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const text = currentSelectionPlainText();
  if (!text) return;
  const editing = activeEditingTarget();
  const live = window.getSelection();
  // A copy: the selection's own range goes with the selection, and this one is what
  // stays lit while the card is open.
  const range = !editing && live?.rangeCount ? live.getRangeAt(0).cloneRange() : null;
  // A text box keeps its selection when it loses the focus, so it can go on being
  // asked where the word is.
  const inBox = editing && (() => [textareaSelectionRect(editing.edit)]);
  const found = {
    text,
    rect: editing ? inBox()[0] : range?.getBoundingClientRect() || null,
    range,
    rects: inBox || null,
    sentence: editing ? sentenceAroundSelection(editing.edit) : sentenceAroundRange(range),
    // A word on a card, or in the editor, has no place in the text to go back to. It
    // is still a word from this file.
    anchor: captureSourceAnchor() || openFileAnchor()
  };
  dismissSelectionAfterUse();
  openDictionary(found);
});

el.searchSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const text = currentSelectionPlainText();
  if (!text) {
    showToast("Select some text first, then tap search.", "error");
    return;
  }
  openWebSearchFor(text);
  dismissSelectionAfterUse();
});

// ── "Done" ────────────────────────────────────────────────────────────────
//
// The only control on the bar that does nothing to the selection: it puts the
// bar away and drops the selection with it.
//
// It exists because a phone had no visible way out. Escape has always cleared a
// selection and a phone has no Escape; tapping elsewhere is the gesture people
// reach for, and until src/notes/touch-selection.js grew an outside-press
// listener a tap anywhere but the note itself did nothing at all. That listener
// is the fix; this is the affordance, because a dismissal you have to discover
// by guessing where to tap is one people learn to work around rather than use.
//
// pointerdown and preventDefault, like every other button here: a click would
// let the compatibility mouse sequence through, and on this one that is a caret
// dropped into the note on the way out.
el.dismissSelectionBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  dismissSelectionAfterUse();
});

// Copy, Share and Search are finished with the selection the moment they have
// its words. They used to put only the BAR away and leave the selection
// standing — so the very next scroll or tap brought the bar straight back over
// a passage the reader had already copied. Same exit as "Done".
function dismissSelectionAfterUse() {
  hideNotesSelectionButton();
  clearTouchSelection();
  try { window.getSelection()?.removeAllRanges(); } catch (_) { /* nothing selected */ }
}

// ⋯ — the other rows of the phone bar. pointerdown and preventDefault like
// every other button here, so the selection it is about survives the press.
el.selectionMoreBtn?.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  // A menu left open would hang where the rows are about to be.
  closeAllRenderMenus();
  closePillHighlightMenu();
  setSelectionBarExpanded(!el.selectionFloat?.classList.contains("is-expanded"));
});

// A button that cannot do anything is worse than an absent one, and there is no
// polyfill for a share sheet. Removed rather than hidden so nothing — the
// formatting row's overflow arithmetic, a screen reader, the phone bar's
// wrap — has to know about a permanently invisible child.
if (!navigator.share) el.shareSelectionBtn?.remove();

// ── The touch selection controller ─────────────────────────────────────────
//
// Armed only on a real touchscreen whose PRIMARY pointer is a finger, and only
// where the CSS Custom Highlight API exists to paint what it takes over — see
// canTouchSelect(). On every other machine this call binds nothing, adds no
// class, and leaves the native path and styles/31-touch-selection.css exactly as
// they were. Called unconditionally all the same: the gate is re-evaluated on
// the media query's own `change` event, so a tablet that gains or loses a mouse
// switches paths without a reload.
initTouchSelection();

[el.notesView, el.questionView, el.answerView].forEach((view) => {
  view?.addEventListener("scroll", hideNotesSelectionButtonUnlessPinned, { passive: true });
});

// The paper too, on a phone: the bar sits beside the selection there as well,
// so it steps aside while the pages scroll and comes back beside the passage.
// Only the phone bar — suspendSelectionBarForScroll is a no-op for the desktop
// pill, which this surface has never hidden on scroll.
onDocumentScrollers("scroll", suspendSelectionBarForScroll, { passive: true });

// The persistent "make a card" control (the floating pill only exists while a
// selection is live) used to be a ➕ in each face header, beside the mode
// toggles it had nothing to do with. It now lives in the selection strip with
// the other selection tools — see the `make-card` action in
// handleRenderToolbarAction (rendered view) and the edit-toolbar handler (raw).

// ── Make a cloze from a rendered-view text selection ───────────────────────
// Clozes ({{…}}) can be authored in the raw editor, but it's far quicker to
// highlight the word(s) you want to hide right in the rendered card or notes
// and press the header "make cloze" button ([…]). We find the highlighted text
// in the underlying markdown SOURCE and wrap it in {{ }} — or unwrap it if it
// was already a cloze (a toggle, matching the editor's [{…}] button) — then
// re-render and save. No need to drop into edit mode.


// The standalone per-face "[…] make cloze" buttons were folded into the inline
// render toolbar's cloze control (data-render-action="cloze" → the same
// makeClozeFromSelection driver), so there's no separate button to wire here.

// ── Rendered-view formatting toolbar ───────────────────────────────────────
// A persistent row (bold/italic/underline/strike/code, a text-colour and a
// highlight split-button, and cloze) sits above each rendered card face and the
// notes preview. It formats the current text selection WITHOUT entering raw-edit
// mode: it locates the selection in the markdown source (occurrence-aware, so a
// repeated word is styled in place) and reuses the exact same transform
// functions as the raw editor's toolbar (toggleWrap, applyInlineStyleProperty,
// …), then re-renders and autosaves.


onDomReady(initRenderToolbars);

// After initRenderToolbars, which fills the selection pill's format slot: the
// overflow menu records what it is moving, and both want the markup settled.
onDomReady(initNotesHeadOverflow);
onDomReady(initNotesTocFolding);
onDomReady(initNotesFoldTwisties);
onDomReady(initNotesSectionLines);
onDomReady(initPagedNotes);
// After the paged view, whose own ResizeObserver this hands the block to hold.
onDomReady(initNotesResizeHold);
onDomReady(initNotesCaretLine);
onDomReady(initMarkMenu);
onDomReady(initDocumentMarkMenu);
// A paper's highlight of words gets the mark menu's Adjust too — handed in,
// because the adjuster is built on the highlighter, which imports pdf-highlights.
setDocumentHighlightAdjust({ start: startDocumentHighlightAdjust, can: canAdjustDocumentHighlight });
onDomReady(initDocumentPinchZoom);
onDomReady(initDocumentCanvasRecovery);
// A return to the app repaints the ink as well as checking the pages under it.
setDocumentCanvasRecoveredHook(repaintDocumentInk);
onDomReady(initDocumentRegionSelect);
onDomReady(() => {
  initReadingRail();
  // Two things care that the chrome just folded or unfolded, and only one of
  // them can hold the single handler slot — so this file, which knows both,
  // calls both. The second is the side-by-side pane: on a phone its two halves
  // are LENGTHS measured from where the reading stage starts (see
  // applyStackedSpace), and folding the appbar and the tabs row moves that by
  // ~130px without firing a resize. Left un-remeasured the halves stayed sized
  // for the old layout, so the panel and the screen disagreed about how much
  // room there was and the page scrolled past it into blank.
  setChromeCollapseHandler(() => {
    refreshReadingRail();
    refreshHighlightSplitSpace();
  });
  // The rail's Focus mode and Full screen rows are copies that read their state
  // back off the original buttons, so they have to be told when a mode changes
  // by some route other than pressing them: Ctrl+. , Ctrl+Q, Escape, the phone's
  // Back key, or the browser's own F11. Registered rather than imported for the
  // reason the collapse handler above is — src/ui/chrome.js sits low in the
  // import graph and the rail sits high; this file is the one that knows both.
  setChromeModesHandler(refreshReadingRailModes);
  // ...and the Landscape row, which is a copy in the same way.
  setOrientationModesHandler(refreshReadingRailModes);
  // ...and the Teleprompter row (src/notes/teleprompter.js), which the rail
  // imports, so it cannot be imported back.
  setTeleprompterChangedHook(refreshReadingRailModes);
  initTeleprompter();
  // ...and the PDF's (src/documents/pdf-teleprompter.js), the same way.
  setPdfTeleprompterChangedHook(refreshReadingRailModes);
  initPdfTeleprompter();
  // The Landscape switch: write down where the reader is on both reading
  // surfaces before the screen turns, so the holds that follow the re-flow put
  // them back there (src/notes/resize-hold.js, relayoutDocumentHoldingReader).
  setBeforeOrientationChangeHandler(() => {
    if (documentSurfaceShown()) noteSettledDocumentPosition();
    noteSettledNotesPosition();
  });
});
// The pill's Highlight and ✕ need a description of the PDF selection taken
// while it is still alive, and src/notes/selection.js cannot import the module
// that makes one without closing an import cycle it documents at length. Same
// registration idiom as the two hooks above.
onDomReady(() => setDocumentPillCaptureHook(captureDocumentSelection));
onDomReady(() => setPillSwatchPaintHook(refreshPillHighlightSwatch));
// Pressing the number on an annotated highlight opens that note.
//
// Registered rather than imported for the reason setHighlightBadgeHandler's own
// comment gives: the badge module runs inside the render pipeline, and both
// halves of this call — the mark-ordinal lookup in notes/anchors.js and the
// popup in notes/highlight-note-editor.js — reach back into that pipeline. This
// file already knows both ends, which is what makes it the place to join them.
//
// The ordinal, not the DOM position: on a note built lazily chunk by chunk the
// two are different numbers, and sourceMarkIndexFor is what maps between them.
// The same mapping for a selection laid over an existing highlight (see
// overlappingMark in src/format/highlight.js): in the note it has to be the
// SOURCE ordinal, checked against the mark's words; on every other surface the
// whole source is rendered, and the DOM index is the ordinal.
onDomReady(() => setMarkOrdinalResolver((view, mark) => (view === el.notesView
  ? verifiedSourceMarkIndexFor(view, mark)
  : [...view.querySelectorAll("mark")].indexOf(mark))));
onDomReady(() => setHighlightBadgeHandler((mark, rect, noteText) => {
  const index = verifiedSourceMarkIndexFor(el.notesView, mark);
  if (index < 0) return;
  // The pane first, when there is one: the note this badge names is already on
  // screen there, and revealing it beats covering the note with a window
  // showing what is beside it. cycleToLocator says whether it could — false
  // means the pane is closed, is beside the paper rather than this note, or does
  // not list this highlight — and the popup is the answer for all three.
  //
  // markCount is what revealNoteMark tests before it will trust an ordinal, and
  // the pane's own entries carry it; here the ordinal is already resolved
  // against the DOM, so the locator needs only the index.
  if (cycleToLocator({ markIndex: index })) return;
  openHighlightNoteEditor(index, rect, noteText);
}));
// ── Side by side ────────────────────────────────────────────────────────────
//
// Three ends wired here because none of the three modules may import another:
// src/panels/drawer-highlights.js is reached from the document surface, and
// src/ui/view-mode.js is on the far side of the anchors cycle. main.js is the
// file that knows all of them — the same arrangement setHighlightsChangedHandler
// and setDocumentAttachHandler already use.
onDomReady(() => {
  initHighlightCycle();
  // The drawer's "Side by side" button, in whichever of the two drawers it was
  // pressed in — and its neighbour, which opens the same pane with the whole
  // panel to itself.
  setDrawerSideBySideHandler((surface) => openHighlightSplit(surface));
  setDrawerHighlightsOnlyHandler((surface) => openHighlightSplit(surface, { mode: "only" }));
  // ...and a press on one of that drawer's rows, so an open split follows it
  // rather than showing a different highlight from the one just jumped to.
  setDrawerRowJumpHook((locator) => cycleToLocator(locator));
  // ...and a press on a numbered badge on a page, or on one of the notes printed
  // under it. Same question, same answer: show it here rather than in a window
  // over the page, whenever there is a here to show it in.
  setDocumentNoteRevealHook((locator) => cycleToLocator(locator));
  // Leaving for Cards or the Highlights tab closes the split; moving between
  // Notes and Document moves it.
  setSplitViewHook((next) => {
    // ▣ is a mode of the page, and stays on only while the reader is on one —
    // a PDF or the Canvas (see src/documents/pdf-region.js). Leaving for the
    // cards or the notes leaves it behind; moving between the PDFs and the
    // Canvas is a new document opened, which noteRegionDocumentOpened answers.
    if (next !== "document" && next !== "handwriting") setRegionSelect(false);
    splitFollowsViewMode(next);
  });

  // A PDF region pasted into the note gets the same drag-corner resize a card
  // face does, written back through the notes surface — see
  // setRegionResizeNotesSurface for why it is registered from here.
  setRegionResizeNotesSurface(() => renderTargetConfig("notes"));
  // A Canvas page added before others, duplicated, moved or torn out: the
  // pictures of Canvas spots in the cards and the notes keep showing the page
  // they were made of (remapCanvasRefs), written back the way a resized
  // region is (src/documents/pdf-region-resize.js).
  setCanvasPagesRemappedHook((move) => {
    let cardsChanged = false;
    const seen = new Set();
    [...state.masterCards, ...state.cards].forEach((card) => {
      if (!card || seen.has(card)) return;
      seen.add(card);
      ["question", "answer"].forEach((side) => {
        const next = remapCanvasRefs(card[side], move);
        if (next !== card[side]) { card[side] = next; cardsChanged = true; }
      });
    });
    const notes = state.notes;
    const nextNotes = remapCanvasRefs(notes, move);
    if (nextNotes !== notes) {
      const surface = renderTargetConfig("notes");
      surface.setSource(nextNotes);
      if (isNotesShown()) surface.rerender();
    }
    if (cardsChanged && isCardsShown()) showCard();
    if (cardsChanged || nextNotes !== notes) scheduleDeckAutosave();
  });
  // ...and every region embed's "p. N ↗", wherever it is shown. Registered for
  // the same reason: it closes panels, changes views and switches PDFs, and
  // every module that does those reaches pdf-region-embed.js back through
  // render/enhance.js.
  setPdfRegionGoToHandler((target) => { goToPdfRegion(target); });
  // ...and the blocks on a page, for every picture of a region that shows
  // them (pdf-region-marks.js). Registered for the same reason: pdf-blocks.js
  // renders through render/enhance.js, which reaches that module back.
  setRegionBlockSource({ blocksForPaper, buildStaticBlock, buildStaticShapeText });

  // ── What a highlight can be turned into ─────────────────────────────────
  //
  // "After a highlight is done, when I'm clicking that, there's not much
  // options showing for it." The mark menu had four colours, a pencil and an ✕;
  // everything else you might want to do with a passage you had marked meant
  // selecting the words again, which is the one gesture that cannot reliably
  // re-find a span with tags already round it.
  //
  // Every verb below already existed. Registered rather than imported for the
  // reason set out on setMarkMenuActions: src/notes/mark-menu.js is reached
  // FROM src/documents/pdf-highlights.js, which src/panels/highlight-index.js
  // imports through highlights-panel.js, so an import back would close a cycle
  // straight through the document surface. This file already imports both ends.
  // The Card buttons on the lasso bar, a picked-up Block and several picked
  // (src/documents/region-card.js) open the same panel the mark menu does.
  setPageAreaCardMaker((markdown, anchor) => createCardFromNotesSelection(markdown, anchor));
  setMarkMenuActions({
    // "Style highlights": how every highlight in the text is drawn, opened on
    // the highlight that was tapped (src/ui/style-popover.js).
    styleHighlights: (markEl) => openSectionStyle("marks", markEl?.isConnected ? markEl : null),
    // The highlight as the contents drawer already describes it — same scan,
    // same text, same anchor, same locator, so a card framed from the mark menu
    // and a jump from the drawer cannot disagree about which highlight it was.
    resolveHighlightEntry: (surface, key) => (surface === "document"
      ? documentHighlightEntries().find((entry) => entry.locator.highlightId === key)
      : noteHighlightEntries().find((entry) => entry.locator.markIndex === key)),
    copy: (text) => copyTextToClipboard(text),
    // Where the highlight IS, as a `pdfref:` — pasted into the notes or a card
    // it renders as a live picture of that spot (pdf-region-embed.js). Only the
    // Document surface lists the row (see DOCUMENT_MARK_HANDLERS).
    copyLocation: (entry) => {
      const record = documentHighlightById(entry?.locator?.highlightId);
      const ref = record ? pdfRegionRefForRecord(record) : null;
      if (!ref) {
        showToast("Couldn't work out where this highlight is", "error");
        return;
      }
      copyTextToClipboard(ref, "Location copied — paste it into your notes or a card");
    },
    // A region as a file: a picture of the box, or the paper's own page cropped
    // to it (pdf-region-download.js). Offered only on a region — see actionsFor
    // on DOCUMENT_MARK_HANDLERS.
    saveRegionImage: (entry) => saveRegionFile(entry, downloadRegionImage),
    saveRegionPdf: (entry) => saveRegionFile(entry, downloadRegionPdf),
    makeCard: (text, anchor, entry) => {
      const id = entry?.locator?.highlightId;
      // Ink has no words. The card gets a picture of what was drawn instead,
      // which needs an upload — so this is the one verb here that is async, and
      // it falls back to the label if the drawing cannot be kept rather than
      // making no card at all.
      // ...except a mark made only of highlighter bands, which is a highlight of
      // something on the page — usually a line of a scan — and gets the page
      // itself, cropped to the band, the way a region does below.
      //
      // On the Canvas, every mark — a region, a shape, a band, a line of
      // handwriting — is a live picture of its spot on the Canvas page, the
      // way a region is on a paper: the ink, the blocks and the shapes round
      // it come with it, and it follows later changes to that page.
      const onCanvas = id ? documentHighlightById(id) : null;
      if (onCanvas?.doc === "notebook") {
        const ref = pdfRegionRefForRecord(onCanvas);
        if (ref) {
          const words = onCanvas.kind === "shape" ? String(onCanvas.text || "").trim() : "";
          createCardFromNotesSelection(words ? `${ref}\n\n${words}` : ref, anchor);
          return;
        }
      }
      if (id && isInkMarkId(id) && inkMarkIsHighlight(id)) {
        const band = documentHighlightById(id);
        if (band?.doc !== "notebook" && band?.quads?.[0]?.rect) {
          createCardFromNotesSelection(pdfRegionRefMarkdown(band.page, band.quads[0].rect, band.pdfId), anchor);
          return;
        }
      }
      if (id && isInkMarkId(id)) {
        inkMarkImageMarkdown(id)
          .then((markdown) => createCardFromNotesSelection(markdown || text, anchor))
          .catch(() => createCardFromNotesSelection(text, anchor));
        return;
      }
      // A region/area highlight carries no words (see pdf-region.js) — the box
      // marks a LOCATION, and the card gets a reference that renders that spot
      // live from the deck's own stored PDF (pdf-region-embed.js) rather than
      // extracted text or a baked screenshot. Synchronous, unlike ink: nothing
      // is rendered or uploaded until the card is actually shown.
      const record = id ? documentHighlightById(id) : null;
      if (record?.kind === "area" && record.quads?.[0]?.rect) {
        createCardFromNotesSelection(pdfRegionRefMarkdown(record.page, record.quads[0].rect, record.pdfId), anchor);
        return;
      }
      // A shape is pictured the same way — a live picture of the spot it is
      // drawn on, shape and all — with a callout's or a text box's own words
      // under it, so the card says what the arrow was for.
      if (record?.kind === "shape") {
        const ref = pdfRegionRefForRecord(record);
        if (ref) {
          const words = String(record.text || "").trim();
          createCardFromNotesSelection(words ? `${ref}\n\n${words}` : ref, anchor);
          return;
        }
      }
      createCardFromNotesSelection(text, anchor);
    },
    // deckLocalId is added HERE and not in the index: a Quick Note is stored in
    // a different deck from the one it came from, so its anchor is the only
    // thing that can say which deck to open first (see captureSourceAnchor,
    // which does the same for a pinned selection).
    pin: (text, anchor, button) => saveQuickNote(text, button, anchor
      ? { ...anchor, deckLocalId: state.localDeckId || null }
      : null),
    // The pane, opened on this highlight. openHighlightSplit first, because
    // cycleToLocator has nothing to point at until it is.
    // As a Block at the end of the Canvas (src/documents/canvas-feed.js).
    toCanvas: (surface, entry) => {
      const item = surface === "document"
        ? pdfHighlightItem(entry?.locator?.highlightId)
        : notesHighlightItemForMark(entry?.locator?.markIndex);
      if (item) placeOnCanvas([item]);
      else showToast("Couldn't find that highlight", "error");
    },
    showInHighlights: (surface, locator) => {
      openHighlightSplit(surface);
      cycleToLocator(locator);
    },
    // ── The two the pill had and a highlight did not ─────────────────────
    //
    // Both needed you to select the words again, which is the one gesture that
    // cannot reliably re-find a span with tags already round it. They are the
    // same functions the pill's own buttons call.
    //
    // Share is registered CONDITIONALLY, and that is the whole of its
    // availability rule: openMarkMenuWith builds no row for a verb that is not
    // a function, so a desktop with no share sheet simply shows one row fewer.
    // Same reason the pill removes its own share button outright rather than
    // leaving it there to apologise.
    //
    // There were four. Read aloud and Translate are gone — Translate because
    // translate.google.com without an `sl`/`tl` pair hands the Android app a
    // link it opens with the passage missing, and the target language that
    // would fix it is a preference this app has nowhere to keep; Read aloud
    // because it went with it rather than stand alone.
    ...(navigator.share ? { share: (text) => shareText(text) } : {}),
    search: (text) => openWebSearchFor(text)
  });
});
// The badges are painted with each page as it renders, and the printed notes are
// rebuilt when a document opens — see the note on setDocumentPagePaintedHook for
// why these are registered rather than imported.
onDomReady(() => {
  // Two things happen as a page paints, in this order and for this reason.
  //
  // repairDocumentHighlightText re-reads the words of any highlight on the page
  // that was stored before the text layer had separators in it (see its own
  // comment) — so the badge, and everything else that names a highlight, is
  // built from the corrected text rather than showing the welded version for one
  // frame and then changing under the reader.
  //
  // repairDocumentHighlightQuads is the same idea about the highlight's
  // GEOMETRY: a quad captured before the text layer knew about font ascents
  // sits a fifth of an em above the words it marks. It repaints the page's
  // marks itself, so it has to run before the badges below, which are pinned to
  // the corner of a quad and would otherwise be placed against the old one.
  setDocumentPagePaintedHook((pageNumber) => {
    repairDocumentHighlightText(pageNumber);
    repairDocumentHighlightQuads(pageNumber);
    // Before the badges, so the badge layer stays the page's LAST child — the
    // thing paintPageNoteBadges re-appends on every repaint precisely to keep.
    // Ink carries its own z-index and would sit correctly either way, but the
    // ordering the layer below relies on is worth not disturbing.
    paintDocumentInk(pageNumber);
    // Blocks after the ink and before the badges: a typed block sits over the
    // handwriting it annotates, and under the numbered badges you press.
    paintDocumentBlocks(pageNumber);
    paintPageNoteBadges(pageNumber);
    // The page's links, fetched now so a press on one has them in hand (see
    // src/documents/pdf-links.js — a web link must open inside the click).
    prefetchDocumentPageLinks(pageNumber);
    // ...and the tint that says which of these marks the pane is currently on.
    // The mark layer was rebuilt from scratch a moment ago — paintDocument
    // Highlights empties it — so the class went with the elements that carried
    // it, and only the pane knows which ones should have it back.
    repaintHighlightLink();
  });
  setDocumentOpenedHook((opened) => {
    syncCanvasPagesPanel();
    // A paper given a moment to finish drawing beside the one in focus (side by
    // side — "catch-up turns" in src/documents/pdf-view.js), or put back after
    // one. Its ink engine is adopted like any paper's and its printed notes are
    // brought up to date; the chrome — the back chip, ▣, the rail — is the
    // focused paper's and is left exactly as it is.
    if (opened.quiet) {
      adoptDocumentInk(opened);
      refreshPdfPageNotes();
      return;
    }
    // A "back" chip left by a link in the last document points into that one.
    resetDocumentLinks();
    // The engine holds decoded strokes for every page it has painted, keyed by
    // page number — and page 7 of the last paper is not page 7 of this one. So
    // it is torn down on a cold open, where openDocumentViewBody has just
    // emptied the view and rebuilt the placeholders and no page has painted a
    // layer yet — and PARKED rather than torn down when the reader is only
    // moving between the deck's two papers, which is what keeps an undo working
    // across a tab switch. adoptDocumentInk decides which from the two facts
    // pdf-view is in a position to know: the document's key, and whether its
    // pages came back out of the park rather than being rebuilt.
    adoptDocumentInk(opened);
    // ...and ▣, which stays on for the paper it was turned on for and no other.
    noteRegionDocumentOpened(opened);
    // The rail as THIS surface last left it. Here rather than in the Write tab's
    // own paint step because both slots need it and this hook is the one place
    // that fires for either: a notebook starts with the rail open (the pen is
    // the whole point of a blank page, and arming is also the only way a mouse
    // can draw at all), a document starts with it shut, and each remembers being
    // told otherwise. Without it, arming the pen on a notebook would follow the
    // reader onto the next paper they opened.
    applyInkRailPreference();
    refreshPdfPageNotes();
  });
  initDocumentInk();
  // The pen bar's + menu (Text, Block, Picture, Page), on a
  // PDF as on a Canvas — see initHandwritingRail.
  initHandwritingRail();
  // The Shapes tool (src/documents/pdf-shapes.js): its own capture-phase
  // listeners on the same scroller, which the ink layer stands down for while
  // it is armed — and the painter every repaint of a page's marks calls.
  initDocumentShapes();
  // Connectors (src/documents/pdf-connectors.js): lines and arrows tied to the
  // blocks and boxes they join, the arrows a picked-up box wears to make one,
  // and the overlay over each page they are drawn in.
  initConnectors();
  // Several things picked up at once, and the bar that arranges them
  // (src/documents/canvas-selection.js).
  initCanvasSelection();
  // ...and a press anywhere off the live paper putting all of it down
  // (src/documents/canvas-dismiss.js).
  initCanvasDismiss();
  // ...and the guides and grid a drag settles onto (src/documents/pdf-guides.js).
  initGuides();
  // What a new callout, text box or sticky note opens straight away: the box
  // to type in, or — a sticky note being its note — the note editor.
  setShapeCreatedHandler((record) => {
    if (record.shape?.type === "sticky") {
      const icon = el.documentView?.querySelector(`.pdf-shape[data-highlight-id="${CSS.escape(record.id)}"]`);
      openHighlightNoteEditor(record.id, icon?.getBoundingClientRect() || null, documentHighlightNote(record.id), DOCUMENT_NOTE_HANDLERS);
      return;
    }
    openShapeTextEditor(record);
  });
  setDocumentShapeTextEditor((id) => openShapeTextEditor(id));
  // A shape's Style row, and the popover at a selected shape.
  initShapeStylePopover();
  initInkRail();
  // ── ✎ | 👁: View only, on the PDFs and on the Canvas ──────────────────────
  //
  // src/documents/view-only.js keeps the switch and every tool asks it; this is
  // what the switch does at the moment it is pressed. Going to 👁 puts down
  // everything the reader had picked up or armed — a Block being typed in is
  // kept, a selection and a waiting Insert are let go, the pen's bar shuts — so
  // nothing is left half-held on a page that can no longer be changed. Back on
  // ✎, the bar comes back as this part last left it.
  applyViewOnlyClasses();
  setViewOnlyChangedHook((slot, on) => {
    if (slot === activeDocSlot()) {
      if (on) {
        commitBlockEdit();
        selectBlock(null);
        selectShape(null);
        clearPick();
        armBlockPlacement(false, { toast: false });
        closeInkRailPopups();
        closeBlockStylePopover();
        closeBlockActionsPopover();
        // Shuts the bar, puts the tool back to the pen and lets a lassoed
        // selection go — without writing the bar's remembered state, which
        // applyInkRailPreference reads back on the way out.
        setInkArmed(false);
      } else {
        applyInkRailPreference();
      }
    }
    refreshInkRail();
    refreshReadingRailModes();
    syncChromeState();
  });
  setDocumentUndoHandlers({
    undo: () => undoDocumentSurface(false),
    redo: () => undoDocumentSurface(true),
    canUndo: () => canUndoDocumentSurface(false),
    canRedo: () => canUndoDocumentSurface(true)
  });
  // A press on a markdown block belongs to the block. Capture, on the same
  // element pdf-ink.js listens on — stopPropagation does not silence a sibling
  // listener on the same node, which is why pdf-ink.js ALSO stands down for
  // anything inside a block by class. Two guards, because the cost of getting
  // this wrong is a pen that moves a block and draws a line across the page in
  // the same gesture.
  onDocumentScrollers("pointerdown", (event) => { handleBlockPointerDown(event); }, true);
  // ── A double-click makes a Block on bare paper — with a mouse only ──────
  //
  // Writing with a pen is a great many quick, close-together taps (dotting an
  // "i", crossing a "t"), and the browser's own dblclick synthesis does not
  // know the difference between two of those and two deliberate clicks. For any
  // pointer it fired mid-stroke and popped the block editor open under the nib,
  // so it was taken out. It is back for a MOUSE only, which never writes dots,
  // along with the T and B keys: Text or a Block where the mouse is
  // (src/documents/page-pointer.js). + Add in the rail is still the door for a
  // pen and a finger.
  initPagePointer({
    // T was Text where the mouse is; there is one thing to put on a page now,
    // a Block, so T and B both put one there, open to type in.
    textAtPointer: (at) => { addHandwritingBlock(at); },
    blockAtPointer: (at) => { addHandwritingBlock(at); }
  });
  // Which clipboard a Ctrl+V on a page means — this app's ink and Blocks, or a
  // picture on the system's (src/documents/page-clipboard.js). The middle
  // button's pan goes first: the paste a middle click fires is not a paste
  // onto the page (src/documents/middle-pan.js).
  initMiddlePan();
  initPageClipboard();

  // A block moved, typed into or deleted: repaint the pages it is on, and let
  // the Write tab's controls re-read what there is to act on.
  setBlocksChangedHandler(() => {
    lastDocumentEdit = "blocks";
    repaintDocumentBlocks();
    // A Canvas page that grows as needed, or is Boundless, reaches as far as
    // what is on it — asked once the hand is off the page.
    scheduleCanvasExtentFit();
    refreshHandwritingBoard();
    // ↶ ↷ answer for both rings now (setDocumentUndoHandlers), so a block step
    // is a reason to repaint whether they can be pressed.
    refreshInkRail();
    // A block moved, resized, reshaped or gone: the lines tied to it are
    // brought up to date, a frame from now.
    scheduleConnectorRelink();
  });
  // A diagram edit — blocks and shapes together — is one step on the blocks'
  // ring, and the shapes half is read and written through here
  // (runDiagramEdit, src/documents/pdf-blocks.js).
  // ...and the same for a stroke, a shape or anything else written to the
  // marks; a Block being dragged, resized or typed into holds the fit back
  // until it is let go.
  setDocumentHighlightsWrittenHook(() => scheduleCanvasExtentFit());
  setCanvasGestureCheck(() => isEditingBlock() || liveBlockGesture());
  // Let go of past a page's edge: the page grows at once, not after a pause.
  setPageGrowSoonHook(() => scheduleCanvasExtentFit({ soon: true }));
  setDiagramShapeIO({
    read: () => documentHighlights().filter((record) => record?.kind === "shape"),
    write: (changes) => applyDocumentRecordChanges(changes)
  });
  // The rail's own state — which tool is on, whether undo has anything to undo,
  // whether a lasso selection exists — answers to ink changing, and pdf-ink.js
  // must not import the rail: the rail imports IT. Registered here, the same
  // way the highlights handler above is, for the same reason.
  //
  // Only the rail. Writing ink goes through commitDocumentHighlights, which
  // already fires notifyHighlightsChanged for everything else that cares — the
  // pane, the badges and the printed page notes — so doing it again here would
  // rebuild all three twice for every stroke.
  setInkChangedHandler(() => {
    lastDocumentEdit = "ink";
    refreshInkRail();
  });

  // ── A sync rewrote the deck the reader is standing in ────────────────────
  //
  // loadDeckFromLibrary({ keepPlace: true }) has just replaced state.notes,
  // state.meta and the cards from the snapshot the sync wrote — without moving
  // the reader's tab or their place. What it cannot do is repaint, because only
  // the surface knows what it is showing. Registered here for the reason every
  // hook in this block is: src/documents/notebook.js imports local-library.js,
  // so that module must not import back into documents/, and this file is the
  // one that knows both ends.
  setDeckReloadedInPlaceHook(() => {
    // Side by side, the note and a paper can both be on screen, and both were
    // rewritten under the reader. The note first: the document's branch below
    // returns early on its own paths.
    if (isNotesShown()) renderNotesViewPinned();
    // What the adopt changed in the meta (src/library/local-library.js). Only
    // where somebody was reading — the other window's Notes scroll, saved with
    // its every keystroke — is nothing the pages show, and repainting every
    // page's ink, Blocks and shapes for it was the Canvas "resetting" each time
    // the Notes beside it in another window were saved.
    const metaChanges = lastAdoptedMetaChanges();
    const pagesMoved = !metaChanges || [...metaChanges].some((key) => !READING_PLACE_META_KEYS.has(key));
    // ...and with both papers up, the suspended one repaints on its next turn.
    if (pagesMoved) noteBesideDocumentStale();
    if (documentSurfaceShown()) {
      // No paper on the stage at all — the offer to attach one, a notebook not
      // started yet, an open that failed. loadDeckSnapshot no longer paints the
      // surface on an in-place reload (it tore a perfectly good document down
      // every time it did), so this is where a paper the sync has just brought
      // in gets opened: the ordinary paint of the tab the reader is already on.
      if (!currentPdfDocument()) { repaintDocumentPart(); return; }
      // The bytes moved — pages added or torn out on another device, or a paper
      // attached there. openDocumentView takes the full path on its own for
      // that, because documentOpenKey carries the sha256 and the park's own
      // sha test rejects the stale entry. Deliberately no `force`: that would
      // throw away a still-valid park on every sync, which is the cost the
      // switch between the two papers exists to avoid.
      // holdReader, and this is the only call site that passes it. A reopen from
      // here is not a reader opening a deck — it is a background sync that
      // happened to land while somebody was on page 240 — so it must put them
      // back on page 240 rather than resume from the deck's stored position,
      // which is where they were whenever it was last written down.
      //
      // That is the report this is for: "I am reading and it throws me to a
      // different page", on every PDF, on desktop and on Android. Three fixes
      // have narrowed WHEN this branch fires wrongly; this one makes firing
      // wrongly cost a re-parse nobody can see.
      if (!openDocumentIsCurrent()) { openDocumentView({ slot: activeDocSlot(), holdReader: true }); return; }
      // ...and when the file is the same, only what sits ON the pages can have
      // moved: the marks, the ink, the blocks, the badges.
      if (pagesMoved) {
        repaintOpenDocumentPages();
        notifyHighlightsChanged();
        // What the sync brought onto a page that grows may reach past it.
        scheduleCanvasExtentFit();
      }
      // The merge just wrote over meta.readingPositionPdf with whichever side's
      // copy carried the newer `at` — which can be a copy on-disk still made
      // before the reader's most recent scroll on THIS device. Re-stamping the
      // reader's actual current page over it now is what stops that staleness
      // from surviving to the next device's pull or this device's next reopen.
      //
      // Only when this paper's OWN place was among what changed. Re-stamping on
      // every adopt also re-stamped the shared meta.readingPosition, which a
      // second window on the Notes writes too — each window's save then moved
      // the other's, back and forth, an adopt every time.
      const ownPlace = docSlotReadingPositionKey(activeDocSlot());
      if (!metaChanges || metaChanges.has(ownPlace) || metaChanges.has("pdfReadingPositions")) scheduleDocumentPositionSave();
    }
    // Cards need nothing — loadDeckSnapshot ends in showCard() either way.
  });
});
// So an edit made on a mark in the note refreshes the highlights pane, without
// highlight-edit.js having to import the panel that owns it.
// Three surfaces answer to a highlight changing. The pane is the obvious
// consumer; the PDF's note badges and printed notes are the second, because
// adding or deleting a note renumbers every note after it. Registered here
// rather than imported into src/documents/pdf-highlights.js, which
// pdf-page-notes.js already imports — this file is the one that knows both ends
// (the same reason setDocumentPagePaintedHook exists below).
onDomReady(() => setDocumentChromeMovedHook(() => {
  rehomeInkRail();
  syncCanvasPagesPanel();
}));
onDomReady(() => setHighlightsChangedHandler(() => {
  // The file's other paper, side by side and suspended, shows marks of its own
  // that this may have changed; it repaints them on its next turn.
  noteBesideDocumentStale();
  // Only when the pane is actually on screen. It is the one container the cards
  // are ever built into now, and building several hundred of them into a hidden
  // box for nobody is the cost this guard exists to refuse.
  if (isHighlightSplitOpen()) refreshHighlightCycle();
  repaintPdfPageNotes();
  // A box shape moved, or a sync brought a block's lines in from elsewhere:
  // their stored ends are brought to where they are tied (a no-op when they
  // are there already, which is what stops this answering itself).
  scheduleConnectorRelink();
  // ...and the pages whose kept pictures carry the marks that just changed
  // (src/documents/pdf-view.js, "The reader's marks, in the picture").
  refreshBakedDocumentPages();
  // ...and the number on a <mark> in the note, which is the same fact on the
  // other reading surface and had nothing painting it.
  //
  // refreshHighlightBadges' only caller was renderNotesView, and every in-place
  // note editor writes with { rerender: false } precisely so that a book is not
  // repainted between keystrokes — so a note written beside the highlight it is
  // about never made its badge appear. Leaving the view and coming back did,
  // because that is a render. That is "I have to juggle to some other panel,
  // then only the numbering appears".
  //
  // Free when nothing moved: the pass returns on its own signature unless a
  // note's NUMBER or TEXT actually changed, which is the only time there is
  // anything to redo.
  refreshHighlightBadges();
  // ...and the two drawers, which are the third consumer. Marked stale rather
  // than rebuilt: both are closed almost all of the time, and rebuilding a
  // book's worth of rows for a drawer nobody is looking at is the cost this
  // whole feature was written to avoid.
  markDrawerHighlightsDirty();
}));


// pointerdown (not click) so preventDefault preserves the live selection.
// Host is any [data-render-target] ancestor rather than .render-toolbar
// specifically: the notes header carries the target too, so its cloze /
// make-card / pin buttons route through this same handler without needing a
// second, near-identical listener. Nearest ancestor wins, so a button inside
// the render toolbar still resolves to the toolbar (which owns the colour menus).
document.addEventListener("pointerdown", (event) => {
  const btn = event.target.closest("[data-render-action], [data-render-color]");
  const host = btn?.closest("[data-render-target]");
  if (btn && host) {
    event.preventDefault();
    event.stopPropagation();
    handleRenderToolbarAction(btn, host);
    return;
  }
  // A pointer down anywhere outside an open split control dismisses its menu.
  if (!event.target.closest(".render-split")) closeAllRenderMenus();
});

// ── Editable images in rendered Notes: corner-drag resize ─────────────────
// state.notes is a plain markdown string, so resizing works by tokenizing it
// into top-level blocks with marked.lexer() (each token's `.raw` is the exact
// source slice), rewriting the one image block, and rejoining `.raw` strings
// back into state.notes — safe inside arbitrary surrounding markdown (lists,
// quotes, code fences) because marked already knows the real block boundaries.
//
// A resized image is persisted as a raw <img> HTML block/inline element
// carrying an absolute pixel width (marked/DOMPurify pass it through
// untouched; DOMPurify's ADD_ATTR allows style/class). Untouched
// `![alt](url)` images are left alone. A standalone image (its own
// paragraph) or one sharing a paragraph with other text are both directly
// resizable in place — every rendered <img> gets wrapped in a block-level
// .diagram-shell, so it always occupies its own visual row regardless of
// markdown-source block boundaries. Only an image buried inside a list or
// blockquote still needs the one-click "move to own line" promote button,
// since extracting it means splicing its enclosing token, not just swapping
// an inline slice. Images are always centered.


// ── Import — one vocabulary, one flow ───────────────────────────────────────
//
// Recall has exactly two kinds of content, and every import produces one or
// both of them:
//
//   deck  — what you open from My Decks. A title, a category (the folder it
//           lives in), ONE notes document, and any number of cards.
//   notes — that single freeform Markdown document (the deck's "Notes" view).
//   cards — question / answer pairs (the deck's "Cards" view).
//
// There is no third thing: files that other apps call slides, pages or
// documents all arrive here as notes, as cards, or as both. The import panel
// says which one it is and lets you change it BEFORE anything is created —
// importing a plain Markdown page used to silently shred it into one card per
// heading, because the parser had no way to say "this is a document, not a
// deck of cards".


// ── Import review UI ────────────────────────────────────────────────────────


// ── Committing a staged import ──────────────────────────────────────────────


try {
  setDeckStoreChannel(typeof BroadcastChannel === "function" ? new BroadcastChannel("recall-deck-store") : null);
} catch {
  setDeckStoreChannel(null); // not supported — single-tab behaviour, as before
}
// ── Keeping the deck on screen in step with the disk ──────────────────────
//
// Anything that writes the open deck other than this window's own save — a sync
// pulling or merging, another window, a quick note pinned into it — is followed
// by a merge of the disk copy into what is on screen (reconcileOpenDeckWithStore).
// Coalesced, because a sync writes one deck several times in a row; and held
// while a card is open in its raw editor or the All Cards panel has focus, whose
// text is not in `state` yet — the save that follows their commit merges anyway.
let openDeckReconcileTimer = null;
function scheduleOpenDeckReconcile(delay = 60) {
  if (openDeckReconcileTimer) clearTimeout(openDeckReconcileTimer);
  openDeckReconcileTimer = setTimeout(() => {
    openDeckReconcileTimer = null;
    // ...and while the hand is on the Canvas: the pen down, a Block being typed
    // in or dragged, a connector being drawn. The merge is safe at any moment,
    // but repainting the page under a stroke, a caret or a drag is not.
    const busy = cardEditActive()
      || isHighlightNoteEditorOpen()
      || inkPenIsDown()
      || isEditingBlock()
      || liveBlockGesture()
      || isConnecting()
      || Boolean(el.allCardsPanel && !el.allCardsPanel.hidden && el.allCardsPanel.contains(document.activeElement)
        && /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName || ""));
    if (busy) { scheduleOpenDeckReconcile(1500); return; }
    reconcileOpenDeckWithStore().catch((error) => console.warn("Could not bring the open deck up to date", error));
  }, delay);
}
setDeckWriteListener((id, origin) => {
  if (origin === "open-deck-save") return;
  if (String(id) === String(state.localDeckId || "")) scheduleOpenDeckReconcile();
});
setAllCardsRefreshHook(() => {
  if (!el.allCardsPanel || el.allCardsPanel.hidden) return;
  if (el.allCardsPanel.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName || "")) return;
  bumpAllCardsRenderId();
  renderAllCards();
});

if (deckStoreChannel) {
  deckStoreChannel.onmessage = (event) => {
    const { type, id } = event.data || {};
    if (indexedDbUnavailable) return;
    // The library was wiped elsewhere (account switch / "Clear this device").
    // Keeping a full cache here would let this tab's next write re-persist
    // decks that were just deleted — or, after an account switch, write the
    // previous account's decks into the new one's library.
    if (type === "clear") {
      deckSnapshotCache.clear();
      pendingDeckWrites.clear();
      return;
    }
    if (!id) return;
    // A write of our own is still in flight for this deck: it is the newer
    // intent, and it will broadcast in turn once it commits. Refreshing here
    // would just install the other tab's copy over ours moments before we
    // overwrite it again.
    if (pendingDeckWrites.has(String(id))) return;
    if (type === "delete") {
      deckSnapshotCache.delete(String(id));
      return;
    }
    deckStoreRequest("readonly", (store) => store.get(String(id)))
      .then((row) => {
        if (pendingDeckWrites.has(String(id))) return; // raced with a local write
        if (row && row.snapshot) {
          deckSnapshotCache.set(String(id), row.snapshot);
          touchDeckSnapshotCache(String(id));
        } else {
          deckSnapshotCache.delete(String(id));
        }
        // The deck on screen here was just changed in another window: bring this
        // one up to date (merging anything typed here on top). This is what
        // used to be missing — the cache was refreshed and the screen was not,
        // so this window's next save wrote its stale copy over the other's.
        if (String(id) === String(state.localDeckId || "")) scheduleOpenDeckReconcile();
      })
      .catch((error) => console.warn("Could not refresh a deck snapshot after another tab changed it", id, error));
  };
}


// Delegated once rather than re-bound on every pill repaint (setSyncIndicator
// rewrites textContent constantly).
el.syncIndicator?.addEventListener("click", () => {
  const action = el.syncIndicator.dataset.action;
  if (action === "signin") showLoginScreen();
  else if (action === "notes-conflict") showNotesConflictModal(el.syncIndicator.dataset.conflictDeck);
});

// The standing signed-out chip (see setSignedOutChip). Boot no longer answers
// an unconfirmed session by showing the login form, so this is the deliberate
// way to it — the user asks for the sign-in when they want syncing back,
// instead of being asked for a password to read decks already on the device.
document.getElementById("signedOutIndicator")?.addEventListener("click", () => {
  showLoginScreen();
});


// ---------------------------------------------------------------------------
// Two-way cloud mirror (last-write-wins per deck, by `updated_at` timestamp).
// The device keeps a full local copy of every cloud deck so the PWA works
// offline; when connectivity returns each deck is reconciled by comparing the
// local library's `updatedAt` against the cloud's `updated_at`.
// ---------------------------------------------------------------------------


// ── Real .docx export ───────────────────────────────────────────────────
// Word's HTML filter never evaluates var(...), and — separately, the actual
// root cause of the "Read Error" image placeholder — it's notoriously
// unable to decode `data:` base64 image URIs at all, even ones a real
// browser renders fine. An HTML-file-wearing-a-.doc-extension can never be
// fully reliable for embedded images because of this. A .docx, on the other
// hand, is just a zip archive of XML parts plus real media files — the
// format Word actually reads natively — so this builds one from scratch:
// a small hand-rolled (uncompressed/STORE) zip writer, and an HTML-DOM to
// WordprocessingML converter that walks the exact same rendered/enhanced
// DOM the HTML and PDF exports use (headings, paragraphs, lists, tables,
// code blocks, links, bold/italic/underline/strike, and images/diagrams —
// each raster-decoded once via canvas and embedded as a real media part
// referenced by relationship id, never as inline base64 text).


// ── EPUB import: one folder per book, one deck per chapter ─────────────────
// An EPUB is a zip container (OCF): META-INF/container.xml points at the
// package document (.opf), whose <manifest> lists every resource and whose
// <spine> gives the reading order. Chapters are converted to Markdown "as
// is" via the same Turndown pipeline used for pasted rich text; embedded
// images are uploaded through the existing Supabase Storage pipeline first so chapter
// Markdown can reference hosted URLs instead of in-zip paths.


// ── Import panel: source pickers ────────────────────────────────────────────


document.getElementById("setupForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const url = document.getElementById("setupUrl").value.trim();
  const key = document.getElementById("setupKey").value.trim();
  const errEl = document.getElementById("setupError");
  errEl.textContent = "";

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".supabase.co")) {
      errEl.textContent = "URL should look like: https://xxxxx.supabase.co";
      return;
    }
  } catch {
    errEl.textContent = "URL should look like: https://xxxxx.supabase.co";
    return;
  }
  if (!key || key.length < 20) {
    errEl.textContent = "Anon key looks too short — paste the full key.";
    return;
  }

  saveSupabaseConfig(url, key);
  // Checked, not discarded: initSupabaseClient leaves supabaseClient null when
  // the library is missing, and setupAuthListener would then throw on
  // `null.auth` — so showLoginScreen() below never ran and Connect looked
  // permanently dead, with the real cause (a blocked CDN) never stated.
  if (initSupabaseClient() !== "ok") {
    showLibraryFailedScreen();
    return;
  }
  setupAuthListener();
  showLoginScreen();
});

document.getElementById("offlineBootRetryBtn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const errEl = document.getElementById("offlineBootError");
  btn.disabled = true;
  if (errEl) errEl.textContent = "";
  try {
    await reloadSupabaseLibrary();
    if (initSupabaseClient() !== "ok") {
      if (errEl) {
        errEl.textContent = navigator.onLine
          ? "Still couldn't load it. A content blocker or network proxy may be blocking cdn.jsdelivr.net."
          : "You're offline — reconnect and try again.";
      }
      return;
    }
    setupAuthListener();
    const session = await getCachedSession();
    if (session?.user) {
      setSignedIn(true);
      await ensureLocalLibraryOwner(session.user.id);
      showAuthenticatedUI();
      if (!appInitialized) {
        setAppInitialized(true);
        initAppForUser();
      }
    } else {
      showLoginScreen();
    }
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("offlineBootChangeProjectBtn")?.addEventListener("click", () => {
  clearSupabaseConfig();
  setSupabaseClient(null);
  showSetupScreen();
});

document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;
  const isSignup = document.getElementById("loginForm").dataset.mode === "signup";
  const errEl = document.getElementById("loginError");
  const submitBtn = document.getElementById("loginSubmitBtn");
  errEl.textContent = "";
  errEl.classList.remove("is-notice");
  submitBtn.disabled = true;
  try {
    if (isSignup) {
      const { outcome } = await handleSignup(email, password);
      if (outcome === "already-registered") {
        errEl.textContent = "That email already has an account — switch to Sign In.";
      } else if (outcome === "confirm-email") {
        // Not an error: the account exists, it just can't sign in yet. Said
        // plainly because the alternative — what this used to do — was nothing
        // at all, which reads as a broken button.
        errEl.textContent = "Account created. Check your email for a confirmation link, then sign in.";
        errEl.classList.add("is-notice");
      }
      // "signed-in" needs no message: onAuthStateChange has already swapped the
      // screen out from under this handler.
    } else {
      await handleLogin(email, password);
    }
  } catch (err) {
    errEl.textContent = describeAuthError(err);
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById("loginToggleBtn")?.addEventListener("click", () => {
  const form = document.getElementById("loginForm");
  const isSignup = form.dataset.mode === "signup";
  form.dataset.mode = isSignup ? "login" : "signup";
  document.getElementById("loginSubmitBtn").textContent = isSignup ? "Sign In" : "Create Account";
  document.getElementById("loginToggleBtn").textContent = isSignup ? "Create account" : "Back to sign in";
  document.getElementById("loginError").textContent = "";
});

document.getElementById("loginChangeProjectBtn")?.addEventListener("click", () => {
  clearSupabaseConfig();
  setSupabaseClient(null);
  showSetupScreen();
});

// Signing out syncs, says what it would cost, and takes the files off the device
// with it — see src/ui/sign-out.js.
document.getElementById("logoutBtn")?.addEventListener("click", (event) => { signOutSafely(event.currentTarget); });

document.getElementById("cancelSyncBtn")?.addEventListener("click", () => {
  el.syncModal.hidden = true;
});

el.sampleBtn?.addEventListener("click", loadSample);
el.fetchBtn.addEventListener("click", fetchUrl);
el.urlInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") fetchUrl();
});
el.myDecksBtn?.addEventListener("click", () => {
  openMyDecksPanel();
});
el.syncNowBtn?.addEventListener("click", () => {
  reconcileAllDecks({ explicit: true });
});
initShutdown();


// Coming back from a frozen tab or a dead connection: check the deadline
// immediately rather than waiting up to a second (and, more importantly, make
// sure a tab that was throttled for an hour syncs the moment it's looked at).
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) autoSyncTick();
});
window.addEventListener("online", autoSyncTick);


el.autoSyncSelect?.addEventListener("change", (e) => {
  setAutoSyncMinutes(parseInt(e.target.value, 10) || 0);
});

// Search prefix, the row under it: what every web search starts with (see
// src/ui/web-search.js). Saved as it is typed, because the menu can be closed
// from under the box — the backdrop, the back gesture — without it ever losing
// the focus a `change` event waits for.
if (el.webSearchPrefix) {
  el.webSearchPrefix.value = getWebSearchPrefix();
  el.webSearchPrefix.addEventListener("input", () => setWebSearchPrefix(el.webSearchPrefix.value));
  // The box says what was kept, once it is no longer being typed in.
  el.webSearchPrefix.addEventListener("blur", () => { el.webSearchPrefix.value = getWebSearchPrefix(); });
  // Enter is "done", which on a phone also puts the keyboard away. Not while an
  // input method is still choosing a character: there it picks one.
  el.webSearchPrefix.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) el.webSearchPrefix.blur();
  });
  // Set in another tab of this browser. key is null when storage was cleared.
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== WEB_SEARCH_PREFIX_KEY) return;
    if (document.activeElement !== el.webSearchPrefix) el.webSearchPrefix.value = getWebSearchPrefix();
  });
}

el.dictionaryBtn?.addEventListener("click", downloadWholeDictionary);
startDictionaryDownload();

// Reflect the saved cadence in the dropdown and start the timer on boot. The
// timer's ticks self-gate on sign-in/online, so it's safe to arm before login.
applyAutoSyncInterval();
// ...and bring that deadline forward when an edit settles, so work reaches the
// other device in about half a minute rather than whenever the cadence comes
// round. Content changes only — a scroll or a navigation save is not work
// anybody is waiting for — and it refuses outright while auto-sync is off. See
// schedulePostEditSync.
setDeckContentSavedHook(schedulePostEditSync);
// A deck just opened: has another device changed it since this one last synced?
setDeckOpenedHook((localId) => { checkDeckFreshness(localId); });
// Realtime for as long as there is somebody signed in to hear about.
setSignedInListener((signedIn) => (signedIn ? startRealtimeSync() : stopRealtimeSync()));
if (isSignedIn) startRealtimeSync();
// Every static [data-md-icon] button gets its SVG once, at startup.
hydrateMyDecksIcons();

el.closeMyDecksBtn?.addEventListener("click", closeMyDecksPanel);
el.myDecksRefreshBtn?.addEventListener("click", () => { closeMyDecksMoreMenu(); renderMyDecksList(); });
// Empty folders sync (src/cloud/folder-sync.js): one made, renamed or deleted
// here goes up shortly after; one that arrives from another device repaints My
// Files if it is open.
setKnownFoldersChangedHook(() => pushFoldersSoon());
window.addEventListener(FOLDERS_SYNCED_EVENT, () => {
  if (el.myDecksPanel && !el.myDecksPanel.hidden) renderMyDecksList();
});


el.myDecksMoreBtn?.addEventListener("click", (e) => { e.stopPropagation(); closeMyDecksNewMenu(); toggleMyDecksMoreMenu(); });
document.getElementById("myDecksMoreCloseBtn")?.addEventListener("click", closeMyDecksMoreMenu);
document.addEventListener("click", (e) => {
  if (!e.target.closest(".my-decks-more")) closeMyDecksMoreMenu();
});


// ＋ New: New file, New folder and Import, in the folder on screen.
el.myDecksNewBtn?.addEventListener("click", (e) => { e.stopPropagation(); closeMyDecksMoreMenu(); toggleMyDecksNewMenu(); });
document.addEventListener("click", (e) => {
  if (!e.target.closest(".my-decks-new")) closeMyDecksNewMenu();
});
el.myDecksNewFolderBtn?.addEventListener("click", () => { closeMyDecksNewMenu(); createFolder(currentMyDecksFolder()); });
el.myDecksNewDeckBtn?.addEventListener("click", () => { closeMyDecksNewMenu(); newDeckInFolder(currentMyDecksFolder()); });


// The one Import: the full Import screen, aimed at the folder on screen.
el.myDecksImportBtn?.addEventListener("click", () => { closeMyDecksNewMenu(); openImportPanel({ folder: currentMyDecksFolder() }); });

// ⋯ → Recently deleted (src/library/trash-dialog.js).
document.getElementById("myDecksTrashBtn")?.addEventListener("click", () => {
  closeMyDecksMoreMenu();
  openTrashDialog();
});

// The same file, onto the deck already open, for a deck that was created without
// a PDF. Not an import: nothing about the deck's title, category, cards or notes
// body is touched — see attachPdfToOpenDeck.
//
// There used to be a second picker here, on the ☰ drawer's "📄 Attach a PDF…"
// row (#attachPdfInput). It is gone with the row: the PDF tab is on every
// open deck now (refreshDocumentTab), and a deck with no paper opens it to the
// card below — same function, same crash reporter, on the surface the paper is
// about to appear on rather than three rows into the app menu.
//
// Registered rather than imported, because src/import/pdf.js already imports
// openDocumentView from src/documents/pdf-view.js and the reverse edge would
// close that cycle; this file is the one that knows both ends.
setDocumentAttachHandler((file) => attachPdfToOpenDeck(file).catch(reportPdfImportCrash));

// View switcher (Grid / Folder / Tree) — pure presentation, repaint from cache.
el.myDecksViewSwitch?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-mydecks-view]");
  if (!btn) return;
  setMyDecksView(btn.dataset.mydecksView);
  // Same place, other view: Tree opens the folders down to it.
  if (btn.dataset.mydecksView === "tree") revealLocationInTree();
  restoreMyFilesScrollOnNextPaint();
  repaintMyDecks();
});

// Display toggle (Tiles / List) — pure presentation, repaint from cache.
el.myDecksDisplayToggle?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-mydecks-display]");
  if (!btn) return;
  setMyDecksDisplay(btn.dataset.mydecksDisplay);
  repaintMyDecks();
});

// Expand-all / Collapse-all (Tree view)
el.myDecksTreeToggleAll?.addEventListener("click", () => {
  setAllFoldersExpanded(el.myDecksTreeToggleAll.dataset.expandAll === "1");
  closeMyDecksMoreMenu();
});


el.myDecksSearch?.addEventListener("input", (e) => {
  const value = e.target.value;
  clearTimeout(myDecksSearchTimer);
  setMyDecksSearchTimer(setTimeout(() => { state.myDecksSearch = value; repaintMyDecks(); }, 160));
});
// Enter opens the best match — the results are ranked, so the top one is
// usually the file you were typing the name of. Typed faster than the
// debounce, the results are brought up to date first so Enter never opens
// what matched three letters ago. Escape with something typed clears the
// search and puts the library back the way it was.
el.myDecksSearch?.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if (state.myDecksSearch !== el.myDecksSearch.value) {
      clearTimeout(myDecksSearchTimer);
      state.myDecksSearch = el.myDecksSearch.value;
      repaintMyDecks();
    }
    if (myDecksSearchTop) loadDeckEntry(myDecksSearchTop.deck, myDecksSearchTop.kind);
    return;
  }
  if (event.key !== "Escape" || !el.myDecksSearch.value) return;
  event.stopPropagation();
  clearTimeout(myDecksSearchTimer);
  el.myDecksSearch.value = "";
  state.myDecksSearch = "";
  repaintMyDecks();
});

// Close any open deck-tile overflow menu on an outside click or Escape.
document.addEventListener("click", (e) => {
  if (!e.target.closest(".deck-tile-overflow")) closeAllDeckTileMenus();
});
// Escape is handled by closeTopmostOverlay(), which peels these menus back
// before the panel itself — a listener here would close both at once.
el.closeImportBtn.addEventListener("click", closeImportPanel);
el.editDeckTitleBtn.addEventListener("click", editCurrentDeckTitle);
el.editDeckCategoryBtn?.addEventListener("click", editCurrentDeckCategory);

// ── My Decks: selection, bulk actions, category filter, export-all ─────────

// Sort order — pure presentation, repaint from cache.
el.myDecksSort?.addEventListener("change", () => {
  setMyDecksSort(el.myDecksSort.value);
  repaintMyDecks();
});

el.myDecksSelectAllCheckbox?.addEventListener("change", (e) => {
  selectAllShownMyDecks(e.target.checked);
});
document.getElementById("myDecksBulkSelectAllBtn")?.addEventListener("click", () => selectAllShownMyDecks(true));
document.getElementById("myDecksBulkClearBtn")?.addEventListener("click", () => clearMyDecksSelection());

// One bulk action at a time: a second press while the first is still moving
// or deleting files would act on the same files twice.
async function runBulkAction(button, action) {
  if (!button || button.dataset.busy) return;
  const bar = el.myDecksBulkActions;
  const buttons = bar ? [...bar.querySelectorAll("button")] : [button];
  buttons.forEach((b) => { b.dataset.busy = "1"; b.disabled = true; });
  try {
    await action();
  } finally {
    buttons.forEach((b) => { delete b.dataset.busy; b.disabled = false; });
    updateMyDecksBulkBar();
  }
}

document.getElementById("myDecksBulkLoadBtn")?.addEventListener("click", (e) => {
  const selections = selectedMyDecks();
  if (selections.length) runBulkAction(e.currentTarget, () => loadSelectedMyDecks(selections));
});

document.getElementById("myDecksBulkCategoryBtn")?.addEventListener("click", (e) => {
  const selections = selectedMyDecks();
  if (selections.length) runBulkAction(e.currentTarget, () => categorizeSelectedMyDecks(selections));
});

document.getElementById("myDecksBulkDeleteBtn")?.addEventListener("click", () => {
  // Folders are passed alongside the files (rather than guarding on file count)
  // so a ticked empty folder is still deletable.
  deleteSelectedMyDecks(selectedMyDecks(), selectedMyFolders());
});

// Delete / Backspace on a focused file deletes it (to Recently deleted, after
// the usual question); with a selection, the selection.
el.myDecksBody?.addEventListener("keydown", (event) => {
  if (event.key !== "Delete" && event.key !== "Backspace") return;
  // A ticked checkbox is the usual focus here, so it counts; a text field
  // never does — Backspace there is typing.
  if (event.target.closest("input:not([type=checkbox]), textarea, select, [contenteditable=\"true\"]")) return;
  if (selectedMyDecks().length || selectedMyFolders().length) {
    event.preventDefault();
    deleteSelectedMyDecks(selectedMyDecks(), selectedMyFolders());
    return;
  }
  const holder = event.target.closest(".my-deck-row, .deck-tile");
  const box = holder?.querySelector(".my-deck-row-checkbox");
  if (!box) return;
  event.preventDefault();
  deleteSelectedMyDecks([{ localId: box.dataset.localId || null, deckId: box.dataset.deckId || null }], []);
});

{
  const bulkExportBtn = document.getElementById("myDecksBulkExportBtn");
  const bulkExportMenu = document.getElementById("myDecksBulkExportMenu");
  if (bulkExportBtn && bulkExportMenu) {
    bulkExportBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const shouldOpen = bulkExportMenu.hidden;
      closeWebDeckExportMenus(bulkExportMenu);
      bulkExportMenu.hidden = !shouldOpen;
      if (shouldOpen) markWebDeckExportMenuOpen(bulkExportMenu);
      bulkExportBtn.setAttribute("aria-expanded", String(shouldOpen));
    });
    // Back up or share the selection — files and whole folders — as one
    // .recall package. See src/backup/share-dialog.js.
    const selectedTitles = (selections) => {
      const index = readLocalDeckIndex();
      return selections.map((sel) => index.find((entry) => (sel.localId && entry.id === sel.localId) || (sel.deckId && String(entry.deckId) === String(sel.deckId)))?.title || "");
    };
    document.getElementById("myDecksBulkShareBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      bulkExportMenu.hidden = true;
      bulkExportBtn.setAttribute("aria-expanded", "false");
      const selections = selectedMyDecks();
      if (!selections.length) return;
      backUpDecks(selections, selectedTitles(selections));
    });
    // Copy every web picture in the selection into storage — see
    // src/images/keep-web-images.js.
    document.getElementById("myDecksBulkKeepWebBtn")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      bulkExportMenu.hidden = true;
      bulkExportBtn.setAttribute("aria-expanded", "false");
      const selections = selectedMyDecks();
      if (!selections.length) return;
      const { keepWebImagesWithFeedback } = await import("./images/keep-web-images.js?v=__BUILD__");
      keepWebImagesWithFeedback(selections);
    });
    bulkExportMenu.querySelectorAll("[data-bulk-export]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        bulkExportMenu.hidden = true;
        bulkExportBtn.setAttribute("aria-expanded", "false");
        const selections = selectedMyDecks();
        if (selections.length) exportSelectedMyDecks(selections, btn.dataset.bulkExport);
      });
    });
  }

  // Export All no longer has a button of its own — its formats are a group
  // inside the "⋯" menu, so picking one closes that menu instead.
  el.myDecksMoreMenu?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-export-all]");
    if (!button) return;
    event.stopPropagation();
    closeMyDecksMoreMenu();
    if (button.dataset.exportAll === "backup") {
      backUpLibraryWithOptions();
    } else {
      exportAllMyDecks(button.dataset.exportAll);
    }
  });

  const restoreBtn = document.getElementById("myDecksRestoreBtn");
  const restoreInput = document.getElementById("restoreFileInput");
  if (restoreBtn && restoreInput) {
    restoreBtn.addEventListener("click", () => { closeMyDecksMoreMenu(); restoreInput.click(); });
    restoreInput.addEventListener("change", async () => {
      const file = restoreInput.files && restoreInput.files[0];
      restoreInput.value = ""; // allow re-selecting the same file later
      if (file) await runRestoreFlow(file);
    });
  }

  document.getElementById("myDecksCheckImagesBtn")?.addEventListener("click", () => {
    closeMyDecksMoreMenu();
    runBrokenImageScan();
  });
}
el.styleBtn.addEventListener("click", openStylePanel);
el.closeStyleBtn.addEventListener("click", closeStylePanel);

// ── Each section's own ◐ ────────────────────────────────────────────────────
//
// One listener for every [data-style-scope-btn] in the app, static or built
// later (the note window's head is built in JS). The view row's one opens
// whichever of Cards / Notes / PDFs / Canvas is showing; a row inside a menu
// (My Files ⋯) anchors on the menu's own button, since the row goes with it.
// The popover shuts every other floating thing first — this panel included —
// so there is only ever one set of style controls, and one popover, on screen.
setOpenAppStyleHandler(openStylePanel);
setSectionStyleSiblings([
  closeStylePanel,
  closeViewExportMenu,
  closeSplitPartsMenu,
  closeMyDecksMoreMenu,
  closeMarkMenu,
  closeBlockStylePopover,
  closeBlockActionsPopover,
  closeInkRailPopups
]);
paintViewStyleButton();
document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-style-scope-btn]");
  if (!button || button.disabled) return;
  event.preventDefault();
  if (button === el.viewStyleBtn) {
    paintViewStyleButton();
    toggleSectionStyle(currentViewStyleScope(), button);
    return;
  }
  const inMenu = button.closest("#myDecksMoreMenu");
  const anchor = inMenu ? document.getElementById("myDecksMoreBtn") : button;
  toggleSectionStyle(button.dataset.styleScopeBtn, anchor);
});
el.bucketBtn?.addEventListener("click", openBucketPanel);
el.closeBucketBtn?.addEventListener("click", closeBucketPanel);
el.bucketRefreshBtn?.addEventListener("click", () => refreshBucketReport());
el.bucketBody?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-bucket-action]");
  if (button && !button.disabled) runBucketAction(button.dataset.bucketAction);
});
// Storage & Data points here rather than importing this panel, and the move
// runs an ordinary sync between copying and deleting (see bucket-panel.js).
setBucketPanelOpener(openBucketPanel);
setBucketSyncRunner(syncAllDecksAndWait);
el.storageBtn?.addEventListener("click", openStoragePanel);
el.closeStorageBtn?.addEventListener("click", closeStoragePanel);
el.storageRefreshBtn?.addEventListener("click", () => refreshStorageReport());
el.storageBody?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-storage-action]");
  if (button && !button.disabled) runStorageAction(button.dataset.storageAction);
  // Per-document offload — one row's own button rather than a panel-wide
  // action, because the whole point is choosing WHICH paper to let go of.
  const offload = event.target.closest("[data-storage-offload]");
  if (offload && !offload.disabled) offloadStorageDocument(offload.dataset.storageOffload);
});
el.resetStyleBtn?.addEventListener("click", resetStyleProfile);
el.syncUpBtn.addEventListener("click", syncStyleToWeb);
el.syncDownBtn.addEventListener("click", () => loadStyleFromWeb(true));
// The panel's controls, wired by the same function as every section popover's
// (src/ui/style-settings.js, wireStyleHost). Its "Section styles" list hands a
// section to the popover, on that section's own ◐ when one is on screen.
wireStyleHost(el.styleControls, { onOpenScope: (scope) => openSectionStyleFromPanel(scope, closeStylePanel) });
el.stylePanel.addEventListener("touchstart", handleStylePanelTouchStart, { passive: true });
el.stylePanel.addEventListener("touchmove", handleStylePanelTouchMove, { passive: false });
el.stylePanel.addEventListener("wheel", handleStylePanelWheel, { passive: false });

el.allCardsPanel.addEventListener("touchstart", handleStylePanelTouchStart, { passive: true });
el.allCardsPanel.addEventListener("touchmove", handleStylePanelTouchMove, { passive: false });
el.allCardsPanel.addEventListener("wheel", handleStylePanelWheel, { passive: false });

el.importPanel.addEventListener("touchstart", handleStylePanelTouchStart, { passive: true });
el.importPanel.addEventListener("touchmove", handleStylePanelTouchMove, { passive: false });
el.importPanel.addEventListener("wheel", handleStylePanelWheel, { passive: false });

if (el.myDecksPanel) {
  el.myDecksPanel.addEventListener("touchstart", handleStylePanelTouchStart, { passive: true });
  el.myDecksPanel.addEventListener("touchmove", handleStylePanelTouchMove, { passive: false });
  el.myDecksPanel.addEventListener("wheel", handleStylePanelWheel, { passive: false });
}

el.diagramModalBody.addEventListener("wheel", handleDiagramWheel, { passive: false });
el.diagramModalBody.addEventListener("pointerdown", handleDiagramPointerDown);
el.diagramModalBody.addEventListener("pointermove", handleDiagramPointerMove);
el.diagramModalBody.addEventListener("pointerup", handleDiagramPointerEnd);
el.diagramModalBody.addEventListener("pointercancel", handleDiagramPointerEnd);

el.allCardsBtn.addEventListener("click", openAllCardsPanel);

// ── Quick Notes board wiring ─────────────────────────────────────
// The toolbar button always opens a fresh board — pass no args, since a click
// event object would otherwise arrive as the options argument.
el.quickNotesBoardBtn?.addEventListener("click", () => openQuickNotesBoard());
// ── The Write tab ────────────────────────────────────────────────────────
//
// Three registrations rather than three imports, for the reason the document's
// own attach handler is registered here: this file is the one that knows both
// ends, and src/handwriting/board.js must not be pulled into view-mode.js or
// pdf-view.js — both of which it reaches.
setHandwritingViewHook(() => enterHandwritingView());
// The Map (src/notes/map-view.js): painted when its tab is pressed or it is
// opened beside another part.
setMapViewHook((options) => showNotesMap(options));
// ...and the ✎ | 👁 pill, the Map's while it is in focus, repainted with the tabs.
setEditPillHook(() => paintMapEditPill());
// ── What a theme change has to redraw ────────────────────────────────────
//
// Everything else the theme touches is CSS or markdown that can be rebuilt. Ink
// is a bitmap: a stroke stores a pen token and the token resolves per theme, so
// until the canvas is drawn again it keeps the colour it was painted in — which
// on the other theme can be the colour of the paper. And a notebook's paper is
// itself decided by the theme when it is on "Match theme" (paperToneForSlot), so it has to be re-asked
// in the same pass or the ink and the page it is on disagree for a frame.
// The paper flipping between white and dark is a repaint of the ink for the
// same reason a theme change is: the pens are chosen for the paper they are on.
// And of the rail, whose swatches are that paper's pens.
// The shapes too: a colour the reader picked is drawn readable on the paper
// under it (paperRecolor in src/format/paper-tones.js), so a new paper is a new
// answer for a black text box and its border.
// And the diagrams in Blocks and text boxes: the one thing on a page whose
// colours are baked when it is drawn rather than read from CSS each paint
// (rerenderPaperDiagrams, src/documents/pdf-blocks.js). A theme change reaches
// them even where the paper did not move, because the paper's palette — the
// theme's accents made readable on it — did.
function redrawPaperDiagrams() {
  rerenderPaperDiagrams();
  if (forgetShapeTextDiagrams()) repaintDocumentShapes();
}
setPaperChangedHook(() => {
  repaintDocumentInk();
  repaintDocumentShapes();
  refreshInkRail();
  redrawPaperDiagrams();
});
setThemeRepaintHook(() => {
  refreshDocumentPaperForTheme();
  repaintDocumentInk();
  repaintInkSheet();
  redrawPaperDiagrams();
});
// ◐ Canvas changed a face or a size: CSS has already moved the words, and the
// Shapes text boxes, which are fitted to their words, and the diagrams, which
// bake their face, are drawn again.
setCanvasTypeChangedHook(() => {
  repaintDocumentShapes();
  redrawPaperDiagrams();
});
setBlockEditFlushHook(() => commitBlockEdit());
setNotebookStartHandler((options) => { startHandwritingNotebook(options); });
setMarkdownPdfStartHandler(() => { openMarkdownPdfDialog({ mode: "new" }); });
// The + Add → Picture… picker. The paste and drop paths land on the same
// function, so a picture arrives on the page the same way — compressed, and as
// a block — however it was offered. Several can be picked at once.
el.handwritingImageInput?.addEventListener("change", () => {
  const files = Array.from(el.handwritingImageInput.files || []);
  el.handwritingImageInput.value = "";
  if (files.length) addHandwritingImages(files);
});
el.appBackBtn?.addEventListener("click", goNavBack);
el.qnCloseBtn?.addEventListener("click", closeQuickNotesBoard);
el.qnManageBtn?.addEventListener("click", openQnCatModal);
el.qnTabs?.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-qn-tab]");
  if (tab) setQuickNotesTab(tab.dataset.qnTab);
});
// The arrows move between tabs, as they do in every tab list.
el.qnTabs?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  setQuickNotesTab(qnBoard.tab === "words" ? "notes" : "words");
  el.qnTabs.querySelector(`[data-qn-tab="${qnBoard.tab}"]`)?.focus();
});
el.qnFilters?.addEventListener("click", (event) => {
  if (event.target.closest("[data-qw-practise]")) { openPractise(() => wordsOnBoard().map(({ card }) => card)); return; }
  if (event.target.closest("[data-qw-export]")) { openWordsExport(boardExport()); return; }
  const words = event.target.closest("[data-qw-filter]");
  if (words) {
    qnBoard.wordFilter = words.dataset.qwFilter;
    renderQuickNotesBoard();
    return;
  }
  const btn = event.target.closest("[data-qn-filter]");
  if (!btn) return;
  const key = btn.dataset.qnFilter;
  // "All" clears the selection; every other chip toggles on top of it.
  if (key === "all") qnBoard.filters.clear();
  else if (qnBoard.filters.has(key)) qnBoard.filters.delete(key);
  else qnBoard.filters.add(key);
  renderQuickNotesBoard();
});
// The words' two menus: which file, and in what order. Painting replaces them, so the
// keyboard is put back on the one that was used.
el.qnFilters?.addEventListener("change", (event) => {
  const which = "qwFile" in event.target.dataset ? "data-qw-file" : "qwSort" in event.target.dataset ? "data-qw-sort" : "";
  if (!which) return;
  qnBoard[which === "data-qw-file" ? "wordFile" : "wordSort"] = event.target.value;
  renderQuickNotesBoard();
  el.qnFilters.querySelector(`[${which}]`)?.focus({ preventScroll: true });
});
// The ⚙ on the dictionary card says what the words show too; and the device's voices,
// which come late, whether they have a 🔊.
const repaintWordsShown = () => {
  if (el.quickNotesBoard && !el.quickNotesBoard.hidden && qnBoard.tab === "words") renderQuickNotesBoard();
};
onDictionaryShowsChange(repaintWordsShown);
onVoicesChange(repaintWordsShown);
initSavedMarks();
// The word it is about is in the file that is going.
onDeckSwap(closeDictionary);
// Column count changes on resize, so the cards rewrap and every span is stale.
window.addEventListener("resize", () => {
  if (el.quickNotesBoard && !el.quickNotesBoard.hidden) layoutQuickNotesGrid();
});
el.qnSearch?.addEventListener("input", () => {
  qnBoard.query = el.qnSearch.value || "";
  renderQuickNotesBoard();
});
// Escape inside the search box clears it first, and only closes the board once
// the box is already empty.
el.qnSearch?.addEventListener("keydown", (event) => {
  // On Words, Enter looks up what was typed when it is not a word already kept.
  if (event.key === "Enter" && !event.isComposing && qnBoard.tab === "words") {
    el.qnBody.querySelector(".qw-lookup-btn")?.click();
    return;
  }
  if (event.key !== "Escape" || !el.qnSearch.value) return;
  event.stopPropagation();
  el.qnSearch.value = "";
  qnBoard.query = "";
  renderQuickNotesBoard();
});
el.qnBody?.addEventListener("click", (event) => {
  if (qnBoard.tab === "words") {
    const lookUpWord = (text, rect) => openDictionary({ text, rect, savedAs: text });
    const word = event.target.closest("[data-qw-open]");
    if (word) openWordOnBoard(word.dataset.qwOpen, lookUpWord);
    else handleWordPress(event, lookUpWord);
    return;
  }
  const jump = event.target.closest("[data-qn-jump]");
  if (jump) { jumpToQuickNoteSource(jump.dataset.qnJump); return; }
  const copy = event.target.closest("[data-qn-copy]");
  if (copy) { copyQuickNote(copy.dataset.qnCopy, copy); return; }
  const del = event.target.closest("[data-qn-delete]");
  if (del) { deleteQuickNote(del.dataset.qnDelete); return; }
  const catBtn = event.target.closest("[data-qn-cat-btn]");
  if (catBtn) { event.stopPropagation(); openQnCatMenu(catBtn.dataset.qnCatBtn, catBtn); }
});
// Floating category-picker actions (menu lives on document.body).
document.addEventListener("click", (event) => {
  const setItem = event.target.closest("[data-qn-set]");
  if (setItem && setItem.closest(".qn-cat-menu")) {
    const menu = setItem.closest(".qn-cat-menu");
    assignQuickNoteCategory(menu.dataset.card, setItem.dataset.qnSet);
    return;
  }
  const manageItem = event.target.closest("[data-qn-manage]");
  if (manageItem && manageItem.closest(".qn-cat-menu")) {
    closeQnCatMenu();
    openQnCatModal();
  }
});
// Manage-categories modal
el.qnCatModalClose?.addEventListener("click", closeQnCatModal);
el.qnCatModal?.addEventListener("click", (event) => {
  if (event.target === el.qnCatModal) closeQnCatModal();
});
el.qnCatAddBtn?.addEventListener("click", addQuickNoteCategory);
el.qnCatNewName?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); addQuickNoteCategory(); }
});
el.qnCatColorPicker?.addEventListener("click", (event) => {
  const swatch = event.target.closest("[data-qn-new-color]");
  if (!swatch) return;
  setQnNewColor(swatch.dataset.qnNewColor);
  renderQnColorPicker(el.qnCatColorPicker, qnNewColor, "qn-new-color");
});
el.qnCatList?.addEventListener("click", (event) => {
  const del = event.target.closest("[data-qn-del]");
  if (del) { deleteQuickNoteCategory(del.dataset.qnDel); return; }
  const recolor = event.target.closest("[data-qn-recolor]");
  if (recolor) { openQnRecolorMenu(recolor.dataset.qnRecolor, recolor); return; }
});
el.qnCatList?.addEventListener("change", (event) => {
  const rename = event.target.closest("[data-qn-rename]");
  if (rename) renameQuickNoteCategory(rename.dataset.qnRename, rename.value);
});

el.toggleAllAnswersBtn?.addEventListener("click", () => {
  setAllCardsAnswersVisible(!allCardsAnswersVisible);
});
el.toggleCompactBtn?.addEventListener("click", () => {
  setAllCardsCompact(!allCardsCompact);
});
el.allCardsFilter?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-filter]");
  if (btn) setAllCardsFilter(btn.dataset.filter);
});
el.closeAllCardsBtn.addEventListener("click", closeAllCardsPanel);

el.allCardsList.addEventListener("click", (event) => {
  const gotoButton = event.target.closest("[data-all-goto]");
  if (gotoButton) {
    event.stopPropagation();
    goToCard(gotoButton.closest(".all-card").dataset.cardId);
    return;
  }

  const gotoSourceButton = event.target.closest("[data-all-goto-source]");
  if (gotoSourceButton) {
    event.stopPropagation();
    // The same jump the single-card view's 📄 button makes — goToCard first
    // so state.current actually points at the row that was clicked, which is
    // what jumpToNoteForCurrentCard reads.
    goToCard(gotoSourceButton.closest(".all-card").dataset.cardId);
    jumpToNoteForCurrentCard();
    return;
  }

  const deleteButton = event.target.closest("[data-all-delete]");
  if (deleteButton) {
    event.stopPropagation();
    deleteAllCard(deleteButton.closest(".all-card").dataset.cardId);
    return;
  }

  const addAfterButton = event.target.closest("[data-all-add-after]");
  if (addAfterButton) {
    event.stopPropagation();
    insertCardAfter(addAfterButton.closest(".all-card").dataset.cardId);
    return;
  }

  const editButton = event.target.closest("[data-all-edit-current]");
  if (editButton) {
    event.stopPropagation();
    toggleAllCardEditor(editButton.closest(".all-card"));
    return;
  }

  const statusButton = event.target.closest("[data-all-status]");
  if (statusButton) {
    event.stopPropagation();
    const item = statusButton.closest(".all-card");
    setAllCardStatus(item.dataset.cardId, statusButton.dataset.allStatus);
    return;
  }

  const item = event.target.closest(".all-card");
  if (item && event.target.closest("a, button, textarea, .cloze") === null) {
    const rendered = event.target.closest(".all-card-question .rendered, .all-card-answer .rendered");
    if (rendered && !item.classList.contains("is-editing")) {
      if (event.detail >= 3) {
        // Triple-click: jump into the raw editor. The two flips this gesture
        // already performed cancel out, so we are back on the clicked face.
        tripleClickAllCardToEditor(item, rendered, event.clientX, event.clientY);
      } else {
        // Clicks 1 and 2 both flip, immediately. Flipping is this list's main
        // gesture and must never wait on a maybe-triple-click.
        flipAllCard(item);
      }
      return;
    }
    flipAllCard(item);
  }
});
el.allCardsList.addEventListener("input", (event) => {
  if (event.target.closest(".all-card-editor")) event.stopPropagation();
});
// A region embed's resize handle (src/documents/pdf-region-resize.js) commits
// straight into state, bypassing the normal edit-and-save path that would
// otherwise resize this row — dispatched here instead so the row's height
// still catches up to its new picture without pulling all-cards.js into an
// import cycle through render/enhance.js.
el.allCardsList.addEventListener("pdfregionresize", (event) => {
  const item = event.target.closest(".all-card");
  if (item) adjustCornellRowHeight(item);
});
el.allCardsList.addEventListener("dragstart", handleAllCardDragStart);
el.allCardsList.addEventListener("dragover", handleAllCardDragOver);
el.allCardsList.addEventListener("drop", handleAllCardDrop);
el.allCardsList.addEventListener("dragend", handleAllCardDragEnd);
el.allCardsList.addEventListener("dragleave", (event) => {
  if (!el.allCardsList.contains(event.relatedTarget)) clearAllCardDropTargets();
});
el.allCardsList.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const item = event.target.closest(".all-card");
  if (!item || event.target.closest("button, .cloze")) return;
  event.preventDefault();
  flipAllCard(item);
});
// ── The ☰ drawer's three export rows, and where they went ────────────────
//
// Five handlers used to stand here: a toggle and a delegated click for
// #exportMenu, the same pair for #exportNotesMenu, and one for
// #drawerExportHighlightsBtn. All five elements are gone from index.html.
//
// Not a feature removal — a de-duplication. Every row of #exportMenu carried
// data-scope="all", which is row for row what VIEW_EXPORT_MENUS.cards already
// offers through the ⇓ beside the tabs, and #exportNotesMenu was the same
// duplicate of VIEW_EXPORT_MENUS.notes. (The comment on the ⇓ dispatch below
// used to say the drawer was still "where a known/review/uncategorized scope is
// chosen"; there was no such row, and there had not been one for some time.)
//
// The highlights dialog was the one with no view menu to duplicate, so it is a
// row on the notes and document view menus now — "hl:open" — rather than
// deleted. handleExportAction and handleExportNotesAction are untouched; the ⇓
// dispatch below is their caller.
let exportSectionPicker = null;
const openExportHighlightsModal = () => {
  if (!el.exportHighlightsModal) return;
  // Painted on every open, so it shows the look last chosen anywhere.
  paintExportThemeOptions(el.exportHighlightsTheme, "exportHighlightsTheme");
  // ...and so is the section checklist, from the choice the pane and the
  // drawer are showing right now.
  exportSectionPicker = mountExportSectionPicker(el.exportHighlightsSections, {
    entriesFor: (surface) => (surface === "document" ? documentHighlightEntries() : noteHighlightEntries())
  });
  if (el.exportHighlightsSectionsField) {
    el.exportHighlightsSectionsField.hidden = !el.exportHighlightsSections?.querySelector(".section-picker-row:not(.is-all)");
  }
  el.exportHighlightsModal.hidden = false;
  lockPageScroll();
};
// The side-by-side pane's own header, which is the only place a reader working
// through a PDF's highlights can reach this without leaving the split they are
// in. The ⇓ beside the tabs carries the same dialog on both reading views.
el.highlightCycleExportBtn?.addEventListener("click", openExportHighlightsModal);

// ── The export button beside the tabs ────────────────────────────────────
//
// It means "export what I am looking at", so its rows come from the view
// (paintViewExportMenu, src/ui/view-mode.js) and every one of them dispatches
// into an export that already existed — the cards and notes exports, the
// highlights dialog, and the Document surface's own three.
//
// It is now the ONLY way into the first two: the ☰ drawer's duplicates of them
// are gone (see above), so this is not a closer way in any more, it is the way
// in. Nothing about the dispatch changed with that — the same four functions
// are called with the same arguments.
el.viewExportBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  if (!el.viewExportMenu) return;
  const open = el.viewExportMenu.hidden;
  // Rebuilt on open as well as on every setViewMode: a deck loaded while the
  // menu has never been opened has never had it painted.
  if (open) paintViewExportMenu();
  el.viewExportMenu.hidden = !open;
  el.viewExportBtn.setAttribute("aria-expanded", String(open));
});

document.addEventListener("pointerdown", (event) => {
  if (!el.viewExportMenu || el.viewExportMenu.hidden) return;
  if (event.target.closest("#viewExportMenu, #viewExportBtn")) return;
  closeViewExportMenu();
}, { capture: true, passive: true });

// ── Side by side: the ⫿ beside the tabs ────────────────────────────────────
//
// Opens another part of this file beside the one in focus (src/ui/view-mode.js,
// openSplitPart). The same menu is what the reading rail's "Side by side" row
// opens, so there is one list of choices and one place that acts on it.
el.splitPartsBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleSplitPartsMenu();
});

document.addEventListener("pointerdown", (event) => {
  if (!el.splitPartsMenu || el.splitPartsMenu.hidden) return;
  if (event.target.closest("#splitPartsMenu, #splitPartsBtn, #readingRailSplitBtn")) return;
  closeSplitPartsMenu();
}, { capture: true, passive: true });

el.splitPartsMenu?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-split-action]");
  if (!button) return;
  closeSplitPartsMenu();
  runSplitPartsAction(button.dataset.splitAction);
});

onDomReady(initSplitPartsFocus);

el.viewExportMenu?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-view-export]");
  if (!button) return;
  closeViewExportMenu();
  const action = button.dataset.viewExport;
  // "surface:format". A bare format is the cards menu, which is the one that
  // also carries a scope — always "all", which is the only scope any menu has
  // ever offered (the drawer's copy said the same thing and is now gone).
  const [surface, format] = action.includes(":") ? action.split(":") : ["cards", action];
  // A file with a look — PDF, Word, HTML — asks which look first (src/export/
  // theme-dialog.js). Markdown, JSON, SQL and the original PDF have none.
  const styledTitle = exportThemeTitle(surface, format);
  if (styledTitle) {
    askExportTheme({ title: styledTitle }).then((theme) => {
      if (!theme) return;
      if (surface === "cards") handleExportAction(format, "all", { theme });
      else if (surface === "notes") handleExportNotesAction(format, { theme });
      else if (surface === "doc") handleExportDocumentAction(format, { theme });
    });
    return;
  }
  if (surface === "cards") handleExportAction(format, "all");
  else if (surface === "notes") handleExportNotesAction(format);
  else if (surface === "doc") handleExportDocumentAction(format);
  // The row that took over from the drawer's "🔴⇓ Export Highlights…". Not a
  // format — it opens the dialog that asks which one, plus the three questions
  // only a highlights export has (context lines, chapter headings, notes).
  else if (surface === "hl") openExportHighlightsModal();
});
// The dialog's title for an export that is given a look, or "" for one that
// is not.
function exportThemeTitle(surface, format) {
  const FORMAT_WORDS = { pdf: "PDF", html: "HTML", doc: "Word" };
  if ((surface === "cards" || surface === "notes") && FORMAT_WORDS[format]) {
    return `Export ${surface === "cards" ? "cards" : "notes"} as ${FORMAT_WORDS[format]}`;
  }
  // A Canvas is exported exactly as it is, so it has no look to ask about.
  if (surface === "doc" && activeDocSlot() === DOC_SLOT_NOTEBOOK) return "";
  if (surface === "doc" && /-pdf$/.test(format)) return "Export as PDF";
  return "";
}
el.exportHighlightsCancelBtn?.addEventListener("click", () => {
  if (!el.exportHighlightsModal) return;
  el.exportHighlightsModal.hidden = true;
  unlockPageScroll();
});
el.exportHighlightsModal?.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-export-highlights]");
  if (!button) return;
  const options = {
    contextLines: Math.max(0, Number(el.exportHighlightsContext?.value) || 0),
    includeChapter: el.exportHighlightsChapterToggle?.checked !== false,
    includeNotes: el.exportHighlightsNotesToggle?.checked !== false,
    sections: exportSectionPicker?.read() || null,
    theme: chosenExportTheme(el.exportHighlightsTheme)
  };
  saveExportTheme(options.theme);
  unlockPageScroll();
  handleExportHighlightsAction(button.dataset.exportHighlights, options);
});
el.printRoot.addEventListener("click", (event) => {
  if (event.target.closest("[data-print-close]")) {
    closePrintPreview();
    setStatus("Closed PDF preview.");
    return;
  }
  if (event.target.closest("[data-print-now]")) {
    generatePdfDirectly();
  }
});
el.themeBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  setThemeMenuOpen(el.themeMenu?.hidden ?? true);
});
el.themeMenu?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-theme-option]");
  if (!button) return;
  setTheme(button.dataset.themeOption);
  setThemeMenuOpen(false);
});
el.fileInput.addEventListener("change", (event) => {
  const files = Array.from(event.target.files || []);
  event.target.value = ""; // re-picking the same files must still fire `change`
  // Into the folder My Files was showing when Import was opened.
  loadFiles(files, importAimFolder);
});
el.importPasteSourceBtn?.addEventListener("click", () => {
  showImportSourceDrawer(el.importPasteRow?.hidden ? "paste" : null);
});
el.importUrlSourceBtn?.addEventListener("click", () => {
  showImportSourceDrawer(el.importUrlRow?.hidden ? "url" : null);
});
el.importPasteContinueBtn?.addEventListener("click", stagePastedMarkdown);
el.importPasteCancelBtn?.addEventListener("click", () => showImportSourceDrawer(null));
el.pasteMarkdownInput?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") showImportSourceDrawer(null);
});

// ── Import review step ──────────────────────────────────────────────────────
// A web page's "Keep everything" / "Remove ads and menus again" switch.
el.importDetect?.addEventListener("click", (event) => {
  if (!event.target.closest("[data-import-webpage-toggle]")) return;
  toggleWebPageClutter();
});
el.importContentOptions?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-import-choice]");
  if (!button || button.disabled || !importStaging) return;
  importStaging.content = button.dataset.importChoice;
  renderImportReview();
});
el.importTargetOptions?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-import-choice]");
  if (!button || button.disabled || !importStaging) return;
  importStaging.target = button.dataset.importChoice;
  renderImportReview();
});
el.importDeckListRows?.addEventListener("change", (event) => {
  const box = event.target.closest("[data-import-deck]");
  if (!box || !importStaging) return;
  const deck = importStaging.decks[Number(box.dataset.importDeck)];
  if (deck) deck.selected = box.checked;
  renderImportReview();
});
el.importDeckSelectAll?.addEventListener("change", (event) => {
  if (!importStaging) return;
  importStaging.decks.forEach((deck) => { deck.selected = event.target.checked; });
  renderImportReview();
});
el.importFolderChangeBtn?.addEventListener("click", async () => {
  if (!importStaging) return;
  const chosen = await chooseDeckCategory(importDestinationFolder(), { heading: "Import into folder", hint: "Pick the folder the imported files go into, or make a new one.", confirmLabel: "Choose" });
  if (chosen == null || !importStaging) return;
  importStaging.folder = normalizeDeckCategory(chosen);
  renderImportReview();
});
el.importConfirmBtn?.addEventListener("click", commitStagedImport);
el.importStartOverBtn?.addEventListener("click", () => {
  clearImportStaging();
  showImportSourceDrawer(null);
  setStatus("");
});
el.prevCardBtn.addEventListener("click", () => navigateCard(-1, "prev"));
el.nextCardBtn.addEventListener("click", () => navigateCard(1, "next"));
el.knownBtn.addEventListener("click", () => moveCard("known"));
el.reviewBtn.addEventListener("click", () => moveCard("review"));
el.replayReviewBtn.addEventListener("click", () => replayDeck("review"));
el.replayKnownBtn.addEventListener("click", () => replayDeck("known"));
el.replayUncategorizedBtn.addEventListener("click", () => replayDeck("uncategorized"));
el.replayAllBtn.addEventListener("click", () => replayDeck("all"));
el.shuffleBtn.addEventListener("click", shuffleCards);
el.resetBtn.addEventListener("click", resetQuiz);
el.card.addEventListener("click", (event) => {
  if (performance.now() < state.suppressClickUntil) {
    event.preventDefault();
    return;
  }
  // Deck summary replay buttons
  const replayBtn = event.target.closest("[data-replay]");
  if (replayBtn) {
    replayDeck(replayBtn.dataset.replay);
    return;
  }
  // Checked BEFORE the text-selection guard below: a triple-click has already
  // selected the paragraph by the time this fires, so that guard was swallowing
  // the third click and the gesture never reached the editor at all.
  const rendered = event.target.closest?.("#questionView, #answerView");
  if (rendered && event.detail >= 3 && !isCardActionTarget(event.target)) {
    tripleClickCardToEditor(rendered, event.clientX, event.clientY);
    return;
  }
  if (hasCardTextSelection()) return;
  // From where the press began to where the swipe last saw it — or to where the
  // button came up, for a press on the words that the swipe left to the
  // browser (isMousePressOnCardText in src/cards/swipe.js).
  const isDrag = Math.max(Math.abs(state.dragCurrentX - state.dragStartX), Math.abs(event.clientX - state.dragStartX)) >= 8
    || Math.max(Math.abs(state.dragCurrentY - state.dragStartY), Math.abs(event.clientY - state.dragStartY)) >= 8;
  if (isDrag || isCardActionTarget(event.target)) return;
  flipCard();
});


el.card.addEventListener("pointerdown", handlePointerDown);
el.card.addEventListener("pointermove", handlePointerMove);
el.card.addEventListener("pointerup", handlePointerUp);
el.card.addEventListener("pointercancel", handlePointerCancel);
el.card.addEventListener("touchstart", handleTouchStart, { passive: true });
el.card.addEventListener("touchmove", handleTouchMove, { passive: false });
el.card.addEventListener("touchend", handleTouchEnd);
el.card.addEventListener("touchcancel", handleTouchCancel);

// ── Ctrl Ctrl: back to the view you were just on ─────────────────────────
//
// Two quick taps of Ctrl on their own flip to the previous tab — Notes ↔ PDF,
// or whichever two the reader was last between (switchToPreviousView). A bare
// double Ctrl is bound by neither Chrome nor Firefox, and nothing in this app
// reads Ctrl alone, so it cannot shadow a browser shortcut or one of ours.
//
// A tap is a Ctrl press and release with NOTHING in between: any other key
// (Ctrl+C), a click (Ctrl+click) or a wheel turn (Ctrl+wheel zoom) spoils the
// press and forgets a first tap already counted, so a copy followed by a lone
// Ctrl is never read as a double tap. Capture phase, so an editor that stops
// its own keys still lets the spoiling keydown be seen here.
const CTRL_TAP_MAX_MS = 350;
const CTRL_DOUBLE_TAP_MS = 400;
let ctrlDownAt = 0;
let ctrlPressClean = false;
let ctrlFirstTapAt = 0;

function spoilCtrlTap() {
  ctrlPressClean = false;
  ctrlFirstTapAt = 0;
}

window.addEventListener("keydown", (event) => {
  if (event.key !== "Control") {
    spoilCtrlTap();
    return;
  }
  if (event.repeat) return;
  ctrlDownAt = Date.now();
  ctrlPressClean = !event.shiftKey && !event.altKey && !event.metaKey;
}, true);

window.addEventListener("keyup", (event) => {
  if (event.key !== "Control") return;
  const now = Date.now();
  const tapped = ctrlPressClean && now - ctrlDownAt <= CTRL_TAP_MAX_MS;
  ctrlPressClean = false;
  if (!tapped) {
    ctrlFirstTapAt = 0;
    return;
  }
  if (!ctrlFirstTapAt || now - ctrlFirstTapAt > CTRL_DOUBLE_TAP_MS) {
    ctrlFirstTapAt = now;
    return;
  }
  ctrlFirstTapAt = 0;
  if (anyModalOpen()) return;
  // A field in the stage being left must not keep the caret: keystrokes would
  // go on landing in an editor the reader can no longer see.
  const active = document.activeElement;
  if (active?.matches?.("input, textarea, [contenteditable]")
      && (el.notesStage?.contains(active) || el.documentStage?.contains(active))) {
    active.blur();
  }
  switchToPreviousView();
}, true);

window.addEventListener("pointerdown", spoilCtrlTap, { capture: true, passive: true });
window.addEventListener("wheel", spoilCtrlTap, { capture: true, passive: true });
window.addEventListener("blur", spoilCtrlTap);

document.addEventListener("keydown", (event) => {
  // An editor that owns a key stops the event on its own element, so nothing
  // below should ever see one — installMarkdownKeys does exactly that for the
  // note popup and the Highlights tab's in-place editor. This is the guard
  // against the next surface someone adds and forgets: the handler below
  // catches Ctrl+E wherever it lands, deliberately, which is how it came to
  // flip the notes view behind a popup somebody was typing into.
  if (event.target.closest?.(".highlight-note-editor, .hl-note, #frameCardLayer")) return;
  // Ctrl/Cmd+E toggles raw/rendered view — checked first so it still fires
  // while focus is inside the question/answer/notes edit textareas.
  if ((event.ctrlKey || event.metaKey) && (event.key === "e" || event.key === "E")) {
    event.preventDefault();
    if (state.viewMode === "notes") {
      // Same position handoff as the toolbar button (see el.editNotesBtn) —
      // without the offset this always dropped the caret at line 1, so the
      // shortcut and the button disagreed about where raw mode opens.
      isNotesEditing()
        ? commitNotesEditIfActive()
        : enterNotesEditing(rawOffsetForCurrentNotesScroll());
    } else if (state.viewMode === "cards" && state.cards[state.current]) {
      toggleEditMode(state.flipped ? "answer" : "question");
    }
    return;
  }
  // ── Notes undo/redo ──────────────────────────────────────────────────────
  //
  // Checked BEFORE the card stack and before the textarea guard below, and that
  // reverses a deliberate old decision: those guards exist because "notes
  // textareas already get native per-keystroke undo from the browser". They do
  // not. Every toolbar action, every pill button, every pasted image, every
  // cloze and every highlight writes `textarea.value = …`, and a programmatic
  // value assignment DISCARDS the element's undo transaction — so from the
  // first time you used any feature of the editor, Ctrl+Z could not step back
  // past it. In the rendered view, where highlights are actually made,
  // `state.notes` is mutated directly and there was never any undo at all.
  //
  // Scoped to the notes surface: a card face or any other input keeps the
  // browser's own undo, which for plain typing is finer-grained than this.
  // ── Undo, where the pen is ────────────────────────────────────────────────
  //
  // Handwriting had no keyboard undo at all: the rail's ↶ was the only way to
  // take back a stroke, and on the two surfaces where a keyboard exists the
  // press went somewhere else entirely. In the Document view it fell through to
  // undoCardAction(); with the drawing sheet open over the Cards view the
  // textarea behind it is blurred, so `inNotesSurface` below read true and
  // Ctrl+Z stepped back the NOTE — a change to something the reader could not
  // see, made by a key they pressed to undo something they could.
  //
  // The sheet comes first because it is over everything. Both branches fall
  // through when there is nothing to undo, so the shortcut still reaches the
  // card and note stacks on a surface where no ink has been made.
  // Ctrl+Y is redo here as well as Ctrl+Shift+Z — it is the one a Windows hand
  // reaches for. Without it the press fell through to the card stack's own
  // Ctrl+Y below and redid a CARD action from under the pen.
  const inkChord = (event.ctrlKey || event.metaKey)
    && ((event.key === "z" || event.key === "Z") || (!event.shiftKey && (event.key === "y" || event.key === "Y")));
  const inkWantsRedo = event.shiftKey || event.key === "y" || event.key === "Y";
  if (inkChord && isInkSheetOpen()) {
    event.preventDefault();
    inkWantsRedo ? redoInkSheet() : undoInkSheet();
    return;
  }
  // ── View only: the page's own undo is not a key that does anything ──────
  //
  // Nothing on the page can change (src/documents/view-only.js), so neither
  // may Ctrl+Z take a change back. Swallowed rather than let through: below,
  // it would fall to the card stack and undo a CARD action from a page the
  // reader is only looking at.
  if (inkChord && onDocumentSurface() && documentViewOnly() && !event.target.matches("input, textarea")) {
    event.preventDefault();
    if (canUndoDocumentSurface(inkWantsRedo)) showToast("View only — press ✎ to undo on the page", "info");
    return;
  }
  // ── ...and the other ring on the same surface ────────────────────────────
  //
  // Before the pen's, and only when the blocks are what moved last (or when the
  // pen has nothing left to take back). See lastDocumentEdit for why the two are
  // ordered at all rather than each grabbing the key.
  if (inkChord && onDocumentSurface() && !event.target.matches("input, textarea")
      && canUndoDocumentSurface(inkWantsRedo)) {
    event.preventDefault();
    undoDocumentSurface(inkWantsRedo);
    return;
  }
  // ── The block the reader picked up ───────────────────────────────────────
  //
  // A press on a block picks it up (handleBlockPointerDown), and this is what
  // being picked up is FOR: the five things a pointer is bad at.
  // Delete, because dragging a block to the bin is not a gesture that exists;
  // the arrows, because the last two points of lining a caption up with a figure
  // are a thing to tap out rather than wrestle a finger into; Ctrl+D, because
  // the alternative is retyping it; [ and ], because two overlapping blocks have
  // been stacked in the order they were made since blocks were written, with no
  // way at all to say otherwise; and Enter, because the ✎ is a 20px target.
  //
  // Ahead of the pen's own copy/duplicate/arrow keys, and safe to be: any press
  // on the paper — which is how a lasso starts — puts the block down first (see
  // handleBlockPointerDown), so the two selections cannot both be live.
  if (onDocumentSurface() && !event.target.matches("input, textarea")) {
    if (event.key === "Escape" && (isBlockStylePopoverOpen() || isBlockActionsPopoverOpen() || selectedBlockId())) {
      event.preventDefault();
      closeBlockStylePopover();
      closeBlockActionsPopover();
      selectBlock(null);
      return;
    }
    if (selectedBlockId()) {
      const bare = !event.ctrlKey && !event.metaKey && !event.altKey;
      // Ctrl+Delete: the block AND the lines tied to it, one step — draw.io's
      // "Delete All". A plain Delete leaves them, still tied, for an undo.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        deleteWithConnectors(selectedBlockId());
        return;
      }
      if (bare && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        deleteBlock();
        return;
      }
      if (bare && event.key === "Enter") {
        event.preventDefault();
        editBlock();
        return;
      }
      if (bare && (event.key === "[" || event.key === "]")) {
        event.preventDefault();
        restackBlock(event.key === "]" ? 1 : -1);
        return;
      }
      // ...and all the way, with Ctrl+Shift — read off the key's place, not its
      // character, which Shift turns into { and } on most layouts.
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey
          && (event.code === "BracketLeft" || event.code === "BracketRight")) {
        event.preventDefault();
        restackBlock(event.code === "BracketRight" ? Infinity : -Infinity);
        return;
      }
      if (bare && INK_NUDGE_KEYS[event.key]) {
        event.preventDefault();
        const [dx, dy] = INK_NUDGE_KEYS[event.key];
        nudgeBlock(dx, dy, { coarse: event.shiftKey });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "d") {
        event.preventDefault();
        duplicateBlock();
        return;
      }
    }
  }
  // ── Copy, cut and paste, where the pen is ────────────────────────────────
  //
  // The same three keys everything else in the world uses, on the surface where
  // the thing being copied is a piece of handwriting rather than a run of text.
  // Guarded on there BEING a lassoed selection, so a reader copying words out of
  // a paper still gets the browser's own copy — which is the common case on this
  // surface and must not be taken away by a shortcut for the rarer one. Paste is
  // the exception: it is guarded on this app's clipboard holding ink, since
  // nothing else on this surface can take a paste anyway.
  if ((event.ctrlKey || event.metaKey) && onDocumentSurface() && !event.target.matches("input, textarea")) {
    const key = String(event.key).toLowerCase();
    if ((key === "c" || key === "x") && inkSelectionCount() > 0) {
      event.preventDefault();
      key === "c" ? copyInkSelection() : cutInkSelection();
      refreshInkRail();
      return;
    }
    // Claimed rather than taken, so a picture copied since still pastes as a
    // picture (src/documents/page-clipboard.js): no preventDefault here, or the
    // browser fires no paste event to decide with.
    if (key === "v" && hasInkClipboard() && !documentViewOnly()) {
      // At the mouse, when it is over a page — that is where the reader is
      // pasting; otherwise onto the page in view, beside where it was taken.
      claimPagePaste(() => {
        const at = pagePointAtPointer();
        pasteInkSelection(at ? at.page : null, at);
        refreshInkRail();
      });
      return;
    }
    if (key === "d" && inkSelectionCount() > 0) {
      event.preventDefault();
      duplicateInkSelection();
      refreshInkRail();
      return;
    }
  }
  // ...and the arrows, which move a lassoed selection by a point at a time and
  // by ten with Shift held. A pointer drag is the ordinary way to move ink and
  // it is not a precise one — the last two points of a placement are a thing to
  // tap out, not to wrestle a finger into. Only while something is lassoed, so
  // the arrows still page through a document the rest of the time.
  if (!event.ctrlKey && !event.metaKey && !event.altKey
      && onDocumentSurface() && !event.target.matches("input, textarea")
      && inkSelectionCount() > 0 && INK_NUDGE_KEYS[event.key]) {
    event.preventDefault();
    const [dx, dy] = INK_NUDGE_KEYS[event.key];
    const step = event.shiftKey ? INK_NUDGE_STEP_COARSE : INK_NUDGE_STEP;
    nudgeInkSelection(dx * step, dy * step);
    return;
  }
  // The Map's links are written into the Notes (src/notes/map-edit.js), so on
  // the Map too Ctrl+Z takes back the Notes' last change.
  const inNotesSurface = (state.viewMode === "notes" || state.viewMode === "map")
    && (event.target === el.notesEdit || !event.target.matches("input, textarea"));
  if ((event.ctrlKey || event.metaKey) && inNotesSurface && (event.key === "z" || event.key === "Z")) {
    event.preventDefault();
    event.shiftKey ? redoNotes() : undoNotes();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && inNotesSurface && (event.key === "y" || event.key === "Y")) {
    event.preventDefault();
    redoNotes();
    return;
  }
  // Structural card undo/redo (add/delete/reorder) — checked before the
  // input/textarea guard below so it works from anywhere in the app, but
  // deliberately excluded while a text field is focused so it doesn't fight
  // that field's own native per-keystroke undo (see cardUndoStack comment).
  if ((event.ctrlKey || event.metaKey) && !event.target.matches("input, textarea") && (event.key === "z" || event.key === "Z")) {
    event.preventDefault();
    event.shiftKey ? redoCardAction() : undoCardAction();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.target.matches("input, textarea") && (event.key === "y" || event.key === "Y")) {
    event.preventDefault();
    redoCardAction();
    return;
  }
  if (event.target.matches("input, textarea")) return;
  if (event.key === "Escape") {
    closeTopmostOverlay();
    return;
  }
  // Ctrl/Cmd+. toggles focus mode. Above the viewMode guard below, or it would
  // never fire in the one view it exists for; below the textarea guard, so it
  // can't shadow anything while you're typing raw markdown.
  if ((event.ctrlKey || event.metaKey) && event.key === ".") {
    event.preventDefault();
    setFocusMode(!isFocusModeActive());
    return;
  }
  // Ctrl/Cmd+Q: the same idea one step further — the app's chrome AND the
  // browser's, through the Fullscreen API (see setImmersiveMode). Sits here for
  // the same two reasons Ctrl+. does.
  //
  // Reached from a real keypress, so the user-gesture requirement on
  // requestFullscreen is satisfied. Note that Chrome on Linux and macOS bind
  // this to quitting the browser at a level preventDefault cannot always reach;
  // ⛶ in the notes ⋯ menu is the way in where that happens.
  if ((event.ctrlKey || event.metaKey) && (event.key === "q" || event.key === "Q")) {
    event.preventDefault();
    toggleImmersiveMode();
    return;
  }
  // Card shortcuts are meaningless while any modal/panel is open (it either
  // covers the card stage or shouldn't let keys leak through to it) or while
  // the Notes/Highlights view covers the card stage.
  if (anyModalOpen()) return;
  if (state.viewMode !== "cards") return;
  // A focused cloze handles its own Space/Enter (reveal) — don't also flip.
  if (event.target.closest?.(".cloze")) return;
  if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    flipCard();
  }
  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
    if (event.key === "ArrowDown") event.preventDefault(); // don't also scroll the page
    navigateCard(1, "next");
  }
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    if (event.key === "ArrowUp") event.preventDefault();
    navigateCard(-1, "prev");
  }
  if (event.key === "k" || event.key === "K") moveCard("known");
  if (event.key === "r" || event.key === "R") moveCard("review");
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".theme-select")) {
    setThemeMenuOpen(false);
  }
  if (!event.target.closest(".web-deck-export-wrap, .bulk-export-dropdown")) {
    closeWebDeckExportMenus();
    document.getElementById("myDecksBulkExportBtn")?.setAttribute("aria-expanded", "false");
  }
  // The third branch here closed the drawer's two .menu-wrap export popovers.
  // Both are gone with the rows they hung off; the ⇓ beside the tabs has its
  // own outside-press listener a few hundred lines up (closeViewExportMenu),
  // which is capture-phase and therefore closes on a press rather than on a
  // completed click.
});

el.closeDiagramBtn.addEventListener("click", closeDiagramModal);
el.diagramZoomInBtn?.addEventListener("click", () => zoomDiagramBy(1.25));
el.diagramZoomOutBtn?.addEventListener("click", () => zoomDiagramBy(0.8));
el.diagramModal.addEventListener("click", (event) => {
  if (event.target === el.diagramModal) closeDiagramModal();
});

window.addEventListener("afterprint", () => {
  if (printPreviewOpen || el.printRoot.classList.contains("is-preparing") || el.printRoot.classList.contains("is-preview")) {
    closePrintPreview();
  }
});

// The width a table fit was last computed against. A table is fitted to the
// width it has to fit in, and nothing else — so a resize that did not change
// the width has nothing to redo. That matters because on a phone `resize` is
// mostly the keyboard and the URL bar changing the HEIGHT, and a refit walks
// every table in the note (re-wrapping, re-labelling and re-columning each one)
// before it even gets to the binary search for a font size.
let lastTableFitWidth = window.innerWidth;

window.addEventListener("resize", () => {
  if (window.innerWidth !== lastTableFitWidth) {
    lastTableFitWidth = window.innerWidth;
    scheduleMarkdownTableFit();
  }
  scheduleLiveQuestionFit();
});
// Re-applied only when the PROFILE actually changes. Crossing the layout
// breakpoint no longer always means that — a phone turned on its side stays on
// the phone profile (src/ui/style-tokens.js) — and re-applying an unchanged
// profile is a forced refresh of every table in the note at the one moment the
// reader's place is being held through a re-flow.
function styleEnvironmentChanged() {
  if (detectStyleProfile() === state.activeStyleProfile) return;
  handleStyleEnvironmentChange();
}
[styleMobileMedia, styleCoarsePointerMedia].forEach((media) => {
  if (media?.addEventListener) media.addEventListener("change", styleEnvironmentChanged);
  else if (media?.addListener) media.addListener(styleEnvironmentChanged);
});


window.addEventListener("online", () => { recoverSessionIfPossible(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") recoverSessionIfPossible();
});


// Set up offline support up front, regardless of Supabase config or auth state.
// The service worker and its precache are what make the app usable offline, so
// they must not be gated behind login or a configured cloud project — a logged
// -out user on the login/setup screen should still get the cached app shell and
// all rendering dependencies. (initAppForUser() also calls these post-login; both
// are idempotent.)
installManifestLink();
registerServiceWorker();
// Independent of auth and of any deck being open: the login screen has input
// fields too, and the listener is two cheap handlers on visualViewport.
trackKeyboardInset();
// Must run before the first navigation, so history.replaceState stamps OUR
// entry as the base rather than leaving whatever the page loaded with.
initBackGesture();
// A .recall dropped on the window, opened with the installed app, or sent from
// another app's share sheet. After initBackGesture: the share-target flag is
// taken off the URL with a replaceState, which must stamp over OUR base entry.
installIncomingFiles();
openLinkedFile();

// A tab opened by ⋯ → Open in new tab: ?open=<local deck id>&part=notes.
// The flags come off the URL at once (a reload should land on Home as usual),
// and the deck opens once the app shell is up, i.e. after sign-in and storage.
function openLinkedFile() {
  let id = "";
  try {
    const url = new URL(location.href);
    id = url.searchParams.get("open") || "";
    if (!id) return;
    url.searchParams.delete("open");
    url.searchParams.delete("part");
    history.replaceState(history.state, "", url.pathname + (url.search || "") + url.hash);
  } catch (error) {
    console.warn("Could not read a linked file from the URL", error);
    return;
  }
  whenAppShellShown(() => {
    const deck = readLocalDeckIndex().find((entry) => String(entry.id) === id);
    if (!deck) {
      showToast("That file isn't on this device", "error");
      return;
    }
    openFileAtPart(deck, "notes").catch((error) => console.warn("Could not open a linked file", id, error));
  });
}

// The service worker is registered above regardless, and deliberately: if a
// library really is missing, the single most useful thing this load can do is
// leave behind a worker that has precached the whole app, so the NEXT load
// works. Only the app itself is held back, and only when markdown — which
// every view in Recall goes through — could not be loaded at all.
if (bootLibrariesPresent) bootApp();
else console.error("Boot halted: the markdown libraries are unavailable. See the message on screen.");


// Deck storage is asynchronous now (IndexedDB), so a large amount of this app
// runs in promises — and a promise nobody awaited that rejects is completely
// silent by default. That is the worst possible failure mode for something
// people rely on daily: the app looks like it worked. Nothing here can repair
// the operation, but it makes the failure visible instead of invisible, so a
// save/pin/sync that quietly didn't happen is at least reported once.
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  console.error("Unhandled promise rejection", reason);
  // Storage-shaped failures are the ones worth interrupting for: they mean a
  // write may not have landed. Anything else stays in the console.
  if (isQuotaExceededError(reason) || /indexeddb|objectstore|transaction|database/i.test(String(reason?.name || reason?.message || reason))) {
    showToast("Something didn't save correctly — reload the app to be safe", "error");
  }
});

window.addEventListener("pagehide", () => {
  // Before flushWorkingDeck, which builds the deck snapshot the anchor rides
  // in: this is a synchronous localStorage write and it is the copy that
  // survives an OS killing a backgrounded phone app mid-IndexedDB-write.
  flushReadingPositionSave();
  flushWorkingDeck();
  flushActivity();
  // The stretch of reading still open becomes a row, on the device now.
  flushReadingLog();
  // A sync in progress holds the deck index in memory between checkpoints (see
  // beginIndexBatch), so a tab that goes away mid-sync would leave the last few
  // pulled decks with a snapshot in IndexedDB and no index entry naming it —
  // which the next boot's orphan sweep would then throw away. Backgrounding a
  // phone mid-sync is the ordinary way that happens, and this is the moment to
  // close it. Nothing to do when no batch is open.
  try { flushIndexBatch(); } catch (error) { console.warn("Could not flush the deck index", error); }
  // Blob URLs for still-queued images are per-document; releasing them here
  // keeps a long-lived PWA session from accumulating them across navigations.
  revokeLocalImageUrls();
});


document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    setLastHiddenAt(Date.now());
    flushReadingPositionSave();
    flushWorkingDeck();
    // Same reason as the pagehide handler above; on mobile this is the event
    // that actually fires when the app is swiped away.
    try { flushIndexBatch(); } catch (error) { console.warn("Could not flush the deck index", error); }
    // The time log flushes itself on this event (src/stats/activity.js); this
    // sends it on, so the other devices see these minutes before the next sync.
    pushReadingStatsInBackground();
    // And the reading log's rows (src/stats/reading-log-sync.js).
    flushReadingLog();
    pushReadingLogInBackground();
    return;
  }
  // Coming back to a backgrounded PWA used to show whatever was on screen when
  // you left it until the next auto-sync tick (off by default) — so on a phone,
  // where the app is backgrounded constantly, edits from another device could
  // sit unseen indefinitely. reconcileAllDecks self-gates on sign-in and
  // connectivity and dedupes overlapping runs, so this is safe to just call.
  if (!lastHiddenAt || Date.now() - lastHiddenAt < FOREGROUND_SYNC_IDLE_MS) {
    // Back after a short absence: not worth a whole sync, but worth one cheap
    // question about the deck on screen — it is the one being read and edited.
    if (lastHiddenAt) checkDeckFreshness();
    return;
  }
  setLastHiddenAt(0);
  if (!isSignedIn || !navigator.onLine) return;
  reconcileAllDecks({ explicit: false });
});


window.addEventListener("online", () => {
  updateOnlineIndicator();
  updateDeckEmptyStatus();
  showToast("Back online", "success");
  // Connectivity returned — reconcile the local mirror with the cloud. Debounced
  // so a flaky connection flapping doesn't kick off overlapping syncs.
  if (onlineReconcileTimer) clearTimeout(onlineReconcileTimer);
  setOnlineReconcileTimer(setTimeout(() => {
    setOnlineReconcileTimer(null);
    reconcileAllDecks({ explicit: false });
  }, 1500));
});
window.addEventListener("offline", () => {
  updateOnlineIndicator();
  updateDeckEmptyStatus();
  showToast("You're offline — local files still work", "info");
});
updateOnlineIndicator();

// ── Pictures that were rendered before this device could sign for them ──────
//
// The images bucket is private, so an <img> needs a signed URL, and a signature
// needs a session. bootApp deliberately opens this device's own decks BEFORE
// the session is confirmed (a lapsed token must not be a blank page), so the
// render tail can run with nothing signable — and every image in the note is
// left holding the canonical URL, which the bucket answers 400 to.
//
// On the device that uploaded a picture this is invisible: its bytes are in the
// worker's image cache under exactly that canonical URL. On every other device
// it was the whole bug — a deck arrived by sync, none of its images had ever
// been fetched here, and all of them came up as broken-image placeholders that
// nothing ever revisited.
//
// So the moment the answer lands, ask again. Also on `online`, which covers the
// device that booted with no connection at all. Both are cheap when there is
// nothing waiting: one querySelectorAll that matches nothing.
async function resolveImagesAwaitingSignature() {
  try {
    const retried = await resolveUnresolvedStorageImages(document);
    if (retried.length) await markBrokenImages(retried);
  } catch (error) {
    console.warn("Could not re-resolve images waiting on a signature", error);
  }
}

onSigningReadyChange(() => { resolveImagesAwaitingSignature(); });
window.addEventListener("online", () => { resolveImagesAwaitingSignature(); });

// ── Figures in the reader's bucket ───────────────────────────────────────────
//
// Which figures the bucket holds is an index read with one LIST (see
// cloud/s3-images.js). When it changes — first read at boot, keys arriving,
// a copy finishing — every figure already on screen is resolved again, so one
// that was sent to Supabase first (because the index had not landed yet) is
// moved onto the bucket's URL without waiting for the next render.
async function resolveImagesAfterBucketChange() {
  try {
    await resolveStorageImages(document);
  } catch (error) {
    console.warn("Could not re-resolve images after the bucket changed", error);
  }
}
onS3ImageIndexChange(() => { resolveImagesAfterBucketChange(); });
setBucketKeysChanged(() => {
  refreshS3ImageIndex({ force: true });
  resolveImagesAfterBucketChange();
});

// ── The PDF bucket, when its keys or its contents change under a device ──────
//
// Keys arriving from another device are the moment a paper that showed "this
// device hasn't been given the keys" can open, and the moment any paper this
// device imported before the keys existed can finally go up. Neither waits for
// the reader to leave the tab and come back.
onS3ConfigAdopted(() => {
  if (bucketPanelOpen()) refreshBucketReport();
  refreshS3ImageIndex({ force: true });
  resolveImagesAfterBucketChange();
  retryMissingDocumentOpen().catch((error) => console.warn("Could not reopen the document", error));
  scheduleDocumentBackfill({ force: true });
});

// Said once per paper that actually went up, not once per sync: a run that had
// nothing to do is silent, and a run that stopped says why in the panel.
onDocumentBackfillDone((summary) => {
  if (bucketPanelOpen()) refreshBucketReport();
  if (summary.uploaded) {
    showToast(`Uploaded ${summary.uploaded} PDF${summary.uploaded === 1 ? "" : "s"} to your bucket — your other devices can open ${summary.uploaded === 1 ? "it" : "them"} now`, "success");
  }
});
// ...and once now. bootApp() is started higher up this file, and two of its
// paths settle the session question synchronously — before this line has run
// and there is a listener to hear it. Costs one querySelectorAll that normally
// matches nothing, and removes the dependency on where in the file this sits.
resolveImagesAwaitingSignature();


el.editQuestionBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleEditMode('question');
});

el.editAnswerBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleEditMode('answer');
});

el.goToNotesBtn?.addEventListener('click', (e) => {
  // stopPropagation so tapping it doesn't also flip the card.
  e.stopPropagation();
  jumpToNoteForCurrentCard();
});

el.questionEdit.addEventListener('click', (e) => e.stopPropagation());
el.answerEdit.addEventListener('click', (e) => e.stopPropagation());


// Auto-save when focus leaves the textarea (blur), unless focus moved to the edit button (which handles its own toggle)
// remember:false — a blur is not a decision to go back to the rendered view. It
// fires when you tap the card to flip it, and clearing the raw/rendered
// preference there is precisely what made every flip snap back to rendered.
el.questionEdit.addEventListener('blur', (e) => {
  if (imagePickerActive) return;
  if (!el.questionEdit.hidden && e.relatedTarget !== el.editQuestionBtn) toggleEditMode('question', { remember: false });
});
el.answerEdit.addEventListener('blur', (e) => {
  if (imagePickerActive) return;
  if (!el.answerEdit.hidden && e.relatedTarget !== el.editAnswerBtn) toggleEditMode('answer', { remember: false });
});


if (el.newDeckBtn) {
  el.newDeckBtn.addEventListener("click", () => createNewDeck());
}


if (el.addCardBtn) {
  el.addCardBtn.addEventListener("click", addBlankCardAtCursor);
}

el.deckEmptyAddCardBtn?.addEventListener("click", addBlankCardAtCursor);
el.deckEmptyGoNotesBtn?.addEventListener("click", () => setViewMode("notes"));

if (el.deleteCardBtn) {
  el.deleteCardBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!state.masterCards.length) return;
    const card = state.cards[state.current];
    showConfirmModal("Delete this card?", () => {
      pushCardUndoSnapshot(snapshotCardsState());
      state.masterCards = state.masterCards.filter(c => c.id !== card.id);
      state.cards = state.cards.filter(c => c.id !== card.id);
      delete state.statusById[card.id];
      if (state.current >= state.cards.length) {
        state.current = Math.max(0, state.cards.length - 1);
      }
      showCard();
      setStatus(state.deckId ? "Card deleted locally. Sync to update the cloud copy." : "Card deleted. Ctrl+Z to undo.");
    }, { confirmLabel: "Delete", danger: true });
  });
}


if (deckEmptyNewBtn) deckEmptyNewBtn.addEventListener("click", () => createNewDeck());
if (deckEmptyWebBtn) deckEmptyWebBtn.addEventListener("click", () => openMyDecksPanel());

// The home screen's own buttons, and the two ⌂ entries (app bar and drawer).
initHome();

// Reading progress and the time log (src/stats/). Measured on this device, kept
// on this device, and carried to the others by the sync (src/stats/stats-sync.js).
// A change of the part in focus puts down whatever was picked up on the page
// being left — a Block's ring and arrows, a connector's handles, the Arrange
// bar — rather than leaving them drawn on a paper the keys no longer reach.
setViewSwitchHook((previous, next) => {
  putCanvasThingsDown();
  noteViewSwitch(previous, next);
});
// ...and the Canvas's Pages panel, which outlines the page in view and follows
// the Canvas as it opens, changes and moves between the two stages.
setPageIndicatorUpdatedHook(() => {
  noteDocumentProgress();
  syncCanvasPagesPanel();
});
setReadingAnchorCapturedHook(noteNotesProgress);
initReadingProgressToggles();
// The reading log is rows in the reader's own project (src/stats/reading-log-
// live.js, reading-log-sync.js): reading never saves the file. Only a file
// whose old in-file log has just been moved out is saved, once, lazily.
setReadingLogSaveHook(() => scheduleDeckAutosave({ lazy: true }));
initReadingLogSync();
onReadingRowPressed(openReadingLog);
document.getElementById("readingLogNotesBtn")?.addEventListener("click", openReadingLog);
initActivityLog();


if (helpBtn) helpBtn.addEventListener("click", openHelpModal);
if (helpModalCloseBtn) helpModalCloseBtn.addEventListener("click", closeHelpModal);
if (helpModalCloseFootBtn) helpModalCloseFootBtn.addEventListener("click", closeHelpModal);
if (helpModal) {
  helpModal.addEventListener("click", (e) => {
    if (e.target === helpModal) closeHelpModal();
  });
  helpModal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeHelpModal(); }
  });
}

// ── App Info modal ─────────────────────────────────────────────────────────
// BUILD_STAMP / BUILD_TIME / IS_DEV_BUILD now live in core/build.js — see the
// import at the top of this file. They moved because deploy.yml substitutes
// them, and a placeholder is far easier to reason about in a 35-line leaf
// module than at line 29,441 of a 35,000-line one.


if (appInfoHealthBtn) appInfoHealthBtn.addEventListener("click", runProjectHealthCheck);
initDiagnosticsPanel();
initExtensionStore();


if (appInfoBtn) appInfoBtn.addEventListener("click", openAppInfoModal);
if (appInfoCloseBtn) appInfoCloseBtn.addEventListener("click", closeAppInfoModal);
if (appInfoCheckBtn) appInfoCheckBtn.addEventListener("click", forceRefreshAppInfo);
// Not location.reload(): a reload while the new release is still downloading is
// answered by the old worker with the old page. See applyUpdate.
if (appInfoReloadBtn) appInfoReloadBtn.addEventListener("click", () => applyUpdate({ button: appInfoReloadBtn }));
if (appInfoModal) {
  appInfoModal.addEventListener("click", (e) => {
    if (e.target === appInfoModal) closeAppInfoModal();
  });
  appInfoModal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeAppInfoModal(); }
  });
}


 // longest edge, in px


// ══════════════════════════════════════════════════════════════════════════
// Storage & Data
//
// What the account is actually holding — decks and cards in the database,
// image objects in the Storage bucket, and the copies this device keeps — plus
// the cleanup that used to have no home.
//
// It lives in the app rather than in a SQL snippet for a hard reason: Supabase
// REFUSES to let you delete from the storage tables in SQL (`storage.protect_delete`
// raises "Direct deletion from storage tables is not allowed. Use the Storage
// API instead."), because rows deleted that way leave the underlying files
// orphaned. The Storage API is reachable from here, with the session that owns
// the files — so this is the only place the cleanup can honestly happen.
//
// Everything below is scoped to the signed-in account: RLS makes another user's
// rows invisible, and the bucket policies confine writes and deletes to that
// user's own `{uid}/` folder. There is deliberately no way to wipe someone
// else's data from the app.
// ══════════════════════════════════════════════════════════════════════════


// ── Cleanup ────────────────────────────────────────────────────────────────


// ── Panel ──────────────────────────────────────────────────────────────────


// ── Keeping a pasted animation animated ────────────────────────────────────
// Copying an animated GIF (or animated WebP — what most GIF sites really serve)
// from a web page puts a FLATTENED still on the clipboard — Chrome rasterises
// whichever frame was showing and hands it over as image/png — so pasting one
// stored a motionless picture, no matter that the upload path keeps animated
// files whole. The animation is still reachable: the same clipboard/drag
// carries a text/html fragment (or a text/uri-list) pointing at the original
// file, so we fetch it and store the real bytes when they turn out to animate.
//
// Best-effort throughout: a URL that turns out to be a still, or an offline
// device, falls back to the flattened frame rather than losing the paste. A
// host that serves no CORS headers gets a link to the original instead, when
// its URL plainly names an animation (src/images/paste.js).


// ── A picture pasted or dropped onto a page — a PDF's or a Canvas's ───────
//
// The three handlers below all begin "is this a TEXTAREA?", because every other
// surface in this app that takes an image takes it into markdown at a caret. A
// page has no caret and no markdown: a picture lands on it as a block of its
// own, where it was dropped. So this is checked first, on either tab that shows
// pages, and hands the files to the same addHandwritingImages the + Add →
// Picture… row uses — which asks how to compress them first, as a note does.
//
// A paste into a block's editor, a text box or any other field is that field's:
// it is left to the textarea path below (which compresses too) or to the
// field's own handler. A paste with nothing focused arrives on <body>, which is
// what a press on a page leaves focused — the page is not focusable — so that
// counts as a paste onto the page in view.
//
// So does a paste while focus sits on a control of the page's own chrome: the
// pen's bar, the Text button, the Canvas tab just pressed. Pressing any of those
// and then Ctrl+V used to paste nothing at all, because the paste arrived on
// that button rather than on <body> — the most common way "paste a screenshot
// onto the Canvas" silently did nothing. And so does any paste at all while the
// mouse is over a page, wherever focus was left: that is where the reader is
// pasting.
function pagePasteTarget(target) {
  if (!target || target.matches?.("input, textarea, select") || target.isContentEditable) return false;
  // A dialog or panel open over the page: a picture pasted then would land,
  // unseen, on the page behind it.
  if (anyModalOpen() || document.querySelector(".image-compress-modal, .pdf-block-editor:not([hidden])")) return false;
  if (el.documentView?.contains(target) || target === document.body) return true;
  if (target.closest?.("#documentStage, #documentStageAlt, #documentInkRail, #viewModeRow")) return true;
  return Boolean(pagePointAtPointer());
}

// View only (src/documents/view-only.js): a picture or words pasted or dropped
// onto the page are refused, and said so once, since nothing visibly happens.
// The event is still taken: a dropped file the page lets go of is one the
// browser opens in place of the app.
function refusedByViewOnly(event) {
  if (!documentViewOnly()) return false;
  event.preventDefault();
  showToast("View only — press ✎ to add to the page", "info");
  return true;
}

function handwritingImageDrop(event, files) {
  if (!onDocumentSurface()) return false;
  if (!pagePasteTarget(event.target)) return false;
  const list = Array.from(files || []);
  if (!list.length) return false;
  if (refusedByViewOnly(event)) return true;
  event.preventDefault();
  // Where the pointer is, in the page's own points: where a drop let go, or —
  // a paste has no coordinates of its own — where the mouse is over a page
  // now. Read before anything awaits (the compression dialog), and the
  // picture's top-left corner goes there (addHandwritingImages). Only with no
  // pointer over a page does it fall back to the middle of the page in view.
  const at = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
    ? pdfPointAt(event.clientX, event.clientY)
    : pagePointAtPointer();
  // A picture copied out of this file and pasted back is put down at the
  // address it already has, not uploaded again (src/images/paste.js). Read
  // now, while the event's data can still be read.
  const ownUrl = list.length === 1 ? ownPictureFromTransfer(event.clipboardData || event.dataTransfer) : "";
  addHandwritingImages(list, at, { ownUrl });
  return true;
}

// ── Words pasted onto a page ──────────────────────────────────────────────
//
// The same rule for words as for a picture: Ctrl+V with no field to type into,
// on a PDF or a Canvas, puts what was copied on the page — a Block holding it as
// markdown (converted from the copied page's HTML when there is some, as a
// note's paste is), its top-left corner at the mouse (addHandwritingTextBlock).
// A token this app put on the clipboard for its own copy of ink or Blocks is
// not words to paste: src/documents/page-clipboard.js answers those, and one
// it left alone is a stale copy that means nothing here.
const IN_APP_CLIPBOARD_TOKEN = /^recall-[a-z]+:[a-z0-9]+$/;

function handwritingTextPaste(event) {
  if (!onDocumentSurface() || !pagePasteTarget(event.target)) return false;
  const data = event.clipboardData || window.clipboardData;
  if (!data) return false;
  const plain = data.getData("text/plain") || "";
  if (IN_APP_CLIPBOARD_TOKEN.test(plain.trim())) return false;
  const html = Array.from(data.types || []).includes("text/html") ? data.getData("text/html") : "";
  let markdown = "";
  // See htmlToMarkdown: nothing here can await, so an unloaded converter means
  // the plain words, and the converter is fetched for next time.
  if (html && typeof TurndownService !== "undefined") markdown = htmlToMarkdown(html);
  else if (html) ensureTurndown();
  if (!markdown.trim()) markdown = plain;
  if (!markdown.trim()) return false;
  if (headingNumbersOn()) markdown = stripTypedHeadingNumbersFromMarkdown(markdown);
  if (refusedByViewOnly(event)) return true;
  event.preventDefault();
  addHandwritingTextBlock(markdown, pagePointAtPointer());
  return true;
}

// Copying out of a highlighted code block copies the code — not its marks, not
// the digit on a note badge. See src/render/code-marks.js.
installCodeCopyCleaner();

// Convert rich text/HTML to Markdown on paste in all textareas
document.addEventListener("paste", (event) => {
  const target = event.target;
  const pastedImages = allImageFiles(event.clipboardData || window.clipboardData);
  if (handwritingImageDrop(event, pastedImages)) return;
  if (!pastedImages.length && handwritingTextPaste(event)) return;
  if (target.tagName !== "TEXTAREA") return;

  const clipboardData = event.clipboardData || window.clipboardData;
  if (!clipboardData) return;

  // Image(s) on the clipboard (a screenshot, a copied image, or a multi-file
  // copy out of a folder) → ask how to compress them, then upload to Supabase
  // Storage and insert the markdown.
  const imageFiles = allImageFiles(clipboardData);
  if (imageFiles.length) {
    event.preventDefault();
    // Read the caret and the clipboard's source URL synchronously: the event's
    // clipboardData is unreadable once the handler returns, and resolving it
    // is async, so both have to be captured before awaiting anything.
    const atPos = target.selectionStart;
    const sourceUrl = imageFiles.length === 1 && imageFiles[0].type !== "image/gif" ? animatedSourceUrlFromTransfer(clipboardData) : null;
    // One of this file's own pictures, copied and pasted: its address, not a
    // second upload (src/images/paste.js).
    const ownUrl = imageFiles.length === 1 ? ownPictureFromTransfer(clipboardData) : "";
    insertTransferImages(target, imageFiles, sourceUrl, atPos, { ownUrl });
    return;
  }

  // See htmlToMarkdown: nothing here can await (clipboardData dies with the
  // handler), so an unloaded converter means the browser's own plain-text
  // paste happens, which is what used to happen when the CDN failed anyway.
  if (typeof TurndownService === "undefined") {
    ensureTurndown();
    return;
  }

  const types = clipboardData.types || [];
  if (!types.includes("text/html")) return;

  const html = clipboardData.getData("text/html");
  if (!html) return;

  const plainText = clipboardData.getData("text/plain") || "";

  let markdown = htmlToMarkdown(html);

  // Fall back to plain text when the conversion comes back empty (a fragment
  // that was all page chrome, or a converter that threw). Only then, when
  // there is genuinely something to insert, suppress the native paste — the
  // old order preventDefault-ed first, so a failed conversion swallowed the
  // clipboard entirely and the paste simply never happened.
  if (!markdown.trim()) markdown = plainText;
  if (!markdown) return;
  // Headings copied from a PDF or a web page bring their own numbers; while
  // the note draws its own, those are left behind (src/notes/heading-numbers.js).
  if (headingNumbersOn()) markdown = stripTypedHeadingNumbersFromMarkdown(markdown);

  // Prevent default paste behavior
  event.preventDefault();

  target.focus();
  const start = target.selectionStart;
  const end = target.selectionEnd;
  const val = target.value;
  target.value = val.substring(0, start) + markdown + val.substring(end);
  target.selectionStart = target.selectionEnd = start + markdown.length;
  target.dispatchEvent(new Event("input", { bubbles: true }));
});

// Drag & drop an image file onto a card editor textarea → upload to Supabase Storage and insert markdown.
// dragover must preventDefault on textareas so the drop event fires.
document.addEventListener("dragover", (event) => {
  if (event.target.tagName === "TEXTAREA" && dragContainsImage(event.dataTransfer)) {
    event.preventDefault();
    return;
  }
  // Without this the browser refuses the drop and navigates to the file instead.
  if (documentSurfaceShown() && el.documentView?.contains(event.target)
      && dragContainsImage(event.dataTransfer)) {
    event.preventDefault();
  }
});

document.addEventListener("drop", (event) => {
  if (dragContainsImage(event.dataTransfer) && handwritingImageDrop(event, allImageFiles(event.dataTransfer))) return;
  if (event.target.tagName !== "TEXTAREA") return;
  // Only intercept file drops. Dragging text/URLs into the textarea keeps its
  // normal behavior (they get inserted as text).
  if (!dragContainsImage(event.dataTransfer)) return;
  // Prevent the browser from navigating away to open the dropped file.
  event.preventDefault();
  const imageFiles = allImageFiles(event.dataTransfer);
  if (imageFiles.length) {
    // Same GIF-flattening problem as paste: dragging an animated GIF out of a
    // page hands over a still, with the original's URL alongside it. Only a
    // single dragged image can carry that hint — a multi-file drop is files
    // from a folder, which arrive whole.
    const sourceUrl = imageFiles.length === 1 && imageFiles[0].type !== "image/gif" ? animatedSourceUrlFromTransfer(event.dataTransfer) : null;
    const ownUrl = imageFiles.length === 1 ? ownPictureFromTransfer(event.dataTransfer) : "";
    insertTransferImages(event.target, imageFiles, sourceUrl, event.target.selectionStart, { ownUrl });
  } else showToast("Only image files can be dropped here", "info");
});


onDomReady(initToolbars);

// Global click delegation for any formatting toolbar button
document.addEventListener("click", (e) => {
  const button = e.target.closest(".edit-toolbar button");
  if (button) {
    handleToolbarClick(e);
  }
});

// Toggle a single cloze (fill-in-the-blank) between hidden and revealed on tap.
document.addEventListener("click", (e) => {
  const cloze = e.target.closest(".cloze");
  if (cloze) cloze.classList.toggle("is-revealed");
});


el.clozeToggleBtn?.addEventListener("click", () => toggleClozes(el.card, el.clozeToggleBtn));
el.clozeToggleNotesBtn?.addEventListener("click", () => toggleClozes(el.notesStage, el.clozeToggleNotesBtn));

el.notesFoldAllBtn?.addEventListener("click", () => toggleAllNotesHeadings());

// ⋯ → Open in new tab. The new tab boots like any other and openLinkedFile
// (below) opens this deck on its notes. window.open runs synchronously inside
// the click so a popup blocker lets it through; the flush starts the save
// first, and anything that commits after the new tab has read the deck reaches
// it through the cross-tab deck-store channel like any other tab's edit.
document.getElementById("notesNewTabBtn")?.addEventListener("click", () => {
  if (!state.localDeckId) {
    showToast("Only a file saved in your library can open in a new tab", "error");
    return;
  }
  flushWorkingDeck();
  const url = new URL(location.pathname, location.href);
  url.searchParams.set("open", String(state.localDeckId));
  url.searchParams.set("part", "notes");
  window.open(url.href, "_blank", "noopener");
});

// Keyboard activation for clozes (they carry role="button").
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const cloze = e.target.closest?.(".cloze");
  if (!cloze) return;
  e.preventDefault();
  cloze.classList.toggle("is-revealed");
});

// ── Cloze Review panel ──────────────────────────────────────────────────────
// A deck-wide list of every {{cloze}} — across the Study Notes document and each
// card's Question/Answer — showing one sentence of context on either side, with
// tap-to-reveal reusing the normal .cloze span behaviour. Also offers a
// "quick-cloze a whole column" tool for the tables in the notes document.


el.clozeReviewBtn?.addEventListener("click", openClozePanel);
el.closeClozeBtn?.addEventListener("click", closeClozePanel);
el.clozeBulkBtn?.addEventListener("click", toggleClozePanelAll);
el.clozePanel?.addEventListener("click", (e) => {
  if (e.target === el.clozePanel) closeClozePanel();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && el.clozePanel && !el.clozePanel.hidden) closeClozePanel();
});

 // textarea -> force a resync now


// One shared resize handler re-syncs every highlight backdrop still in the DOM.
// (A per-textarea window listener would leak: the All Cards panel recreates its
// editor textareas on every render, and each captured listener would pin the
// detached DOM subtree in memory forever.)
window.addEventListener("resize", () => {
  // By class, then down. `.highlight-textarea-wrapper > textarea` is a child
  // combinator, which no engine can answer from a class index — so it was a
  // full CSS match over the document, and on a phone `resize` fires every time
  // the keyboard or the URL bar moves. The two-step form is a class lookup
  // (indexed) plus a query inside a handful of small boxes.
  document.querySelectorAll(".highlight-textarea-wrapper").forEach((wrapper) => {
    const textarea = wrapper.querySelector("textarea");
    const backdrop = wrapper.querySelector(".highlight-textarea-backdrop");
    if (!textarea || !backdrop) return;
    backdrop.scrollTop = textarea.scrollTop;
    backdrop.scrollLeft = textarea.scrollLeft;
  });
});


// Global mousedown listener to prevent focus loss in textareas
document.addEventListener("mousedown", (e) => {
  if (e.target.closest(".edit-toolbar")) {
    e.preventDefault();
  }
});

// Dropdown click-to-open toggler (prevents opening on hover)
document.addEventListener("click", (e) => {
  const dropdownToggle = e.target.closest(".edit-toolbar .toolbar-dropdown-toggle");
  if (dropdownToggle) {
    e.preventDefault();
    e.stopPropagation();
    const dropdown = dropdownToggle.closest(".toolbar-dropdown");
    const wasOpen = dropdown.classList.contains("is-open");
    closeAllEditToolbarDropdowns();
    // Toggle current
    if (!wasOpen) {
      dropdown.classList.add("is-open");
    }
    return;
  }

  // Close dropdowns if clicked anywhere else. Scoped to the three toolbars
  // rather than swept out of the document — see closeAllEditToolbarDropdowns:
  // this branch runs on every click in the app, and the sweep it replaces was
  // a full-document CSS match with a book-sized note in the way of it.
  if (!e.target.closest(".edit-toolbar .toolbar-dropdown-content")) {
    closeAllEditToolbarDropdowns();
  }
});


// ── Quick Notes: glanceable, subject-categorised board ───────────
// The quick_notes deck is special: rather than a known/unknown study deck it's
// a place to skim pinned snippets across all decks at a glance, sorted into
// user-defined subject categories. Everything below powers that treatment.


// ── Quick-note source anchors ────────────────────────────────────
// A pin's noteAnchor (where it was pinned FROM) used to live only in the local
// deck snapshot, and appendCardToLocalLibraryDeck drops it entirely when this
// device has no local copy of the quick_notes deck — the normal case, since you
// pin from OTHER decks. That's why source buttons went missing. Anchors now
// live in the quick_notes deck's `meta.noteAnchors` bag ({ [cardId]: anchor }),
// so they're cloud-synced and survive on every device. No migration needed:
// decks.meta already exists.


// ── Recovering lost source links ─────────────────────────────────
// Notes pinned before anchors were stored have no anchor anywhere, so there is
// nothing to restore — but the note's TEXT was copied out of some deck's notes,
// so the origin can be found by searching for it. Every hit is persisted as a
// real anchor, so this search runs once per note and the button is permanent
// from then on. Same idea as resolveCardNoteAnchor's content fallback.


{
  const menuBtn = document.getElementById("mobileMenuBtn");
  const toolbar = document.getElementById("mainToolbar");
  const backdrop = document.getElementById("mobileBackdrop");
  const closeBtn = document.getElementById("toolbarCloseBtn");

  if (menuBtn && toolbar && backdrop) {
    // lockPageScroll(), not `document.body.style.overflow = "hidden"`.
    //
    // The hand-rolled write is what every other overlay in the app already had
    // a shared helper for, and it was the most expensive thing the ☰ button
    // did. body's overflow PROPAGATES to the viewport (styles/01-tokens.css:373
    // sets only overflow-x, so overflow-y is visible and <html> is still the
    // scrolling box), so writing it changes what the viewport scrolls and the
    // browser re-lays out the document to find out. Measured on a 2.5MB book at
    // a 6x CPU throttle: ~75ms on open and ~75ms again on close, against 0-3ms
    // for the class flip that actually moves the drawer.
    //
    // The shared helper now asks whether the page can scroll at all before
    // touching anything (see pageCanScroll), and on this app shell it cannot —
    // so the common case costs nothing, and the rare case where the reader has
    // made the shell taller than the screen gets the same lock every other
    // overlay uses instead of a weaker one that only this button knew about.
    const openMenu = () => {
      refreshDictionaryRow();
      toolbar.classList.add("mobile-open");
      backdrop.classList.add("is-open");
      backdrop.hidden = false;
      menuBtn.setAttribute("aria-expanded", "true");
      lockPageScroll();
    };

    const closeMenu = () => {
      toolbar.classList.remove("mobile-open");
      backdrop.classList.remove("is-open");
      backdrop.hidden = true;
      menuBtn.setAttribute("aria-expanded", "false");
      unlockPageScroll();
    };

    setIsMainMenuOpen(() => toolbar.classList.contains("mobile-open"));
    setCloseMainMenu(closeMenu);

    menuBtn.addEventListener("click", () => {
      toolbar.classList.contains("mobile-open") ? closeMenu() : openMenu();
    });

    if (closeBtn) closeBtn.addEventListener("click", closeMenu);
    backdrop.addEventListener("click", closeMenu);

    toolbar.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      // The exemption that used to stand here was for #exportBtn and
      // #exportNotesBtn, the two rows that expanded a menu INSIDE the drawer
      // rather than opening a panel. Both are gone (their menus duplicated the
      // ⇓ beside the tabs), so every row left in here opens something over the
      // drawer and every one of them wants it closed.
      // Close button, section-label clicks, and all other actions close the
      // drawer — SYNCHRONOUSLY. This used to be setTimeout(closeMenu, 150), and
      // that 150ms was the single largest source of "I press a button and
      // nothing happens". The button's own listener runs first (target phase)
      // and has already opened its panel by the time this bubble handler fires
      // — but every one of those panels is z-indexed 70-240, i.e. UNDER the
      // backdrop (499) and the drawer (500). So the work was done in frame 1
      // and then hidden behind a 55%-black scrim for 150ms before the drawer
      // even began its 220ms slide. Closing here puts the panel on screen in
      // the same frame as the press.
      closeMenu();
    });

    // No private Escape listener here any more: the drawer is an entry in
    // OVERLAY_LAYERS, so the one global Escape handler closes it in the right
    // order relative to everything else (a dialog opened FROM the drawer used
    // to lose its Escape to the drawer underneath it), and the hardware Back
    // key gets the same behaviour for free.
  }
}

// NOTE: the escaped-math repair used to run here, at module scope. It can't
// any more: deck bodies moved to IndexedDB, and bootApp() suspends on its first
// await (initDeckStorage) — so module scope now runs with an EMPTY cache.
// The repair would read every deck as missing, repair nothing, and still stamp
// MATH_ESCAPE_REPAIR_KEY, permanently skipping itself on every device. It is
// now invoked from bootApp immediately after the cache loads, which preserves
// the original guarantee (repaired before any deck can be opened) against the
// new async storage. See runEscapedMathRepair.

// Everything above attaches at module scope, and this file only finishes parsing
// several seconds after the toolbar is on screen (see the boot-click queue in
// index.html). Anything the user pressed in that window landed on a control with
// no listener yet; now that they all have one, honour the press.
(function replayBootClick() {
  const boot = window.__recallBoot;
  if (!boot || typeof boot.take !== "function") return;
  const id = boot.take();
  if (!id) return;
  const target = document.getElementById(id);
  if (!target) return;
  // Must land after initToolbars, which wires several controls — notably the ☰
  // drawer, which every toolbar action lives behind. Replaying before that would
  // click a button whose handler does not exist yet: the exact failure this is
  // here to fix.
  //
  // Both halves of onDomReady put initToolbars first (it registers earlier, on
  // the same listener or the same microtask queue), and setTimeout is a
  // macrotask, so it is later than either. Belt and braces, cheaply.
  const fire = () => window.setTimeout(() => target.click(), 0);
  onDomReady(fire);
})();

// ── The Document surface's own controls ─────────────────────────────────────
//
// Wired here rather than inside src/documents/pdf-view.js for the same reason
// every other surface's listeners are: this file is where the app's DOM is
// bound to its behaviour, and a module that also owned its listeners would have
// to be loaded before the elements it binds to could respond.

// Dark page and region select, as buttons rather than rows in the ⋯ menu. Both
// are MODES, and a mode you cannot see the state of is a mode people report as
// missing — which is exactly what happened to dark page while it was buried in
// the menu ("I am not seeing any option where I can select dark mode"). Their
// aria-pressed is painted by the functions that own the state, so the button is
// right however the mode was flipped.
el.documentDarkBtn?.addEventListener("click", () => { openPaperMenu(el.documentDarkBtn); });
el.documentRegionBtn?.addEventListener("click", () => { toggleRegionSelect(); });

el.documentZoomInBtn?.addEventListener("click", () => zoomDocument(1.25));
el.documentZoomOutBtn?.addEventListener("click", () => zoomDocument(1 / 1.25));
el.documentFitBtn?.addEventListener("click", () => fitDocumentToWidth());

el.documentPageInput?.addEventListener("change", () => {
  const page = Number(el.documentPageInput.value);
  if (Number.isFinite(page) && page > 0) scrollToDocumentPage(page, 0);
  el.documentPageInput.value = "";
});

// ── Following a captured region back to its page ────────────────────────────
//
// The "p. N ↗" on a region embed (src/documents/pdf-region-embed.js), from a
// note, a card face, an All Cards row, a quick note or a highlight's note. The
// region's quad is its own anchor: scheduleNoteJump's document branch already
// knows how to put a page-space box in the middle of the screen, so all that is
// left here is getting OUT of whatever the embed was shown in, onto the right
// one of the deck's PDFs, and showing the reader which box on the page it was.
// The same jump for a ref to the Canvas (CANVAS_REF_ID): its page, on the
// Canvas part, once the Canvas is on the stage.
async function goToCanvasRegion({ page, rect, pressedAt }) {
  if (!(state.meta?.notebook || state.meta?.pdf?.notebook)) {
    setStatus("This file has no Canvas to open that spot in.", "error");
    return;
  }
  recordNavHistory();
  if (isHighlightNoteEditorOpen()) closeHighlightNoteEditor();
  if (el.diagramModal && !el.diagramModal.hidden) closeDiagramModal();
  if (el.allCardsPanel && !el.allCardsPanel.hidden) closeAllCardsPanel();
  if (el.quickNotesBoard && !el.quickNotesBoard.hidden) closeQuickNotesBoard();
  if (state.viewMode !== "handwriting") setViewMode("handwriting");
  const until = performance.now() + 8000;
  while (performance.now() < until
    && !(openDocumentSlot() === DOC_SLOT_NOTEBOOK && currentPdfPageCount() >= page)) {
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  if (state.viewMode !== "handwriting") return;
  if (readerActedSince(pressedAt)) { refreshNavBack(); return; }
  scheduleNoteJump({ pdf: { page }, page, quads: [{ page, rect }], doc: DOC_SLOT_NOTEBOOK }, {
    patient: true,
    flash: false,
    onSettled: () => {
      if (!flashDocumentRegion(page, rect)) setTimeout(() => flashDocumentRegion(page, rect), 300);
      refreshNavBack();
    }
  });
}

async function goToPdfRegion({ page, rect, pdfId }) {
  // Inside the press that asked for this, so the press itself is not "since".
  const pressedAt = performance.now();
  if (pdfId === CANVAS_REF_ID) { await goToCanvasRegion({ page, rect, pressedAt }); return; }
  if (!deckHasPdf(state.meta)) {
    setStatus("This file has no PDF attached to open that region in.", "error");
    return;
  }
  // A ref with no pdfId is the primary paper (see pdfRegionRefMarkdown).
  const wantedPdf = pdfId || PDF_PRIMARY_ID;
  if (!deckPdfById(state.meta, wantedPdf)) {
    setStatus("The PDF this region came from is no longer attached to this file.", "error");
    return;
  }
  // Back returns to the card or the note the press came from.
  recordNavHistory();
  if (isHighlightNoteEditorOpen()) closeHighlightNoteEditor();
  if (el.diagramModal && !el.diagramModal.hidden) closeDiagramModal();
  if (el.allCardsPanel && !el.allCardsPanel.hidden) closeAllCardsPanel();
  if (el.quickNotesBoard && !el.quickNotesBoard.hidden) closeQuickNotesBoard();
  if (state.viewMode !== "document") setViewMode("document");
  // Another of the deck's papers: open that one first. switchToPdf is a no-op
  // when it is already the open one.
  if (deckPdfs(state.meta).length > 1) await switchToPdf(wantedPdf);
  // Coming from Cards or the notes, the paper may not have been opened yet this
  // session — it is read out of the device's store and parsed first. The jump
  // below measures against laid-out pages, so it waits for the right paper to
  // be on the stage (a few seconds at most; after that it tries anyway).
  const until = performance.now() + 8000;
  while (performance.now() < until
    && !(openDocumentPdfId() === wantedPdf && currentPdfPageCount() >= page)) {
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  if (state.viewMode !== "document") return; // the reader went somewhere else meanwhile
  // ...or started reading the paper while it opened. Jumping now, up to eight
  // seconds after the press, would take the page out from under them.
  if (readerActedSince(pressedAt)) { refreshNavBack(); return; }
  scheduleNoteJump({ pdf: { page }, page, quads: [{ page, rect }] }, {
    patient: true,
    flash: false,
    onSettled: () => {
      // The page may still be laying out the first time round; one more try a
      // moment later covers a slow first render of a big page.
      if (!flashDocumentRegion(page, rect)) setTimeout(() => flashDocumentRegion(page, rect), 300);
      refreshNavBack();
    }
  });
}

// The page indicator and the saved reading position both follow the scroller.
//
// ── Once a frame, and never inside the scroll event ──────────────────────
//
// This used to call all three straight from the listener, and "both are cheap
// enough to run on it" was wrong in a way that only a measurement shows. The
// work is not the script — that is tens of milliseconds — it is that each of
// these READS the scroller's geometry and then WRITES to the document, three
// times over: updatePageIndicator reads and then writes the indicator's text,
// scheduleDocumentPositionSave reads again (twice: the page, then the ratio
// within it), and wakeDocumentPager writes a class. Every read after a write
// forces the browser to recompute style and layout there and then, and on a
// paper the recompute is expensive because a PDF's text layer is hundreds of
// positioned spans per page. That flush happens INSIDE the scroll event, which
// is to say inside the frame the reader is waiting on.
//
// Measured on a 40-page paper under a real wheel scroll, this listener alone
// accounted for 362ms of forced style recalculation and 123 extra layouts over
// a 4.6s scroll — against 47ms of script. Taking the same measurement with the
// listener disabled is what identified it: style recalc fell from 481ms to
// 119ms and layouts from 158 to 35.
//
// So: coalesced into one animation frame, so a fling that fires several scroll
// events per frame costs one pass; and inside that pass every read happens
// before any write — currentDocumentPage and currentDocumentRatio now share one
// reading of the page geometry (see documentPageGeometry), so the whole pass
// forces at most one recompute instead of three.
let documentScrollFrame = 0;

onDocumentScrollers("scroll", () => {
  if (documentScrollFrame) return;
  documentScrollFrame = requestAnimationFrame(() => {
    documentScrollFrame = 0;
    // A frame armed by a scroll can run after the document it was about is gone
    // — a deck swap or a tab change lands between the two. Each call below
    // already declines on a torn-down document, so this is not a crash being
    // caught; it is one test in place of three, and a place to say why the frame
    // outlives its document at all.
    if (!documentSurfaceShown()) return;
    // READS first, together, off one geometry table.
    noteSettledDocumentPosition();
    scheduleDocumentPositionSave();
    // ...then the writes.
    updatePageIndicator();
    // The pager sits over the page at 45% opacity so it does not compete with
    // it, and comes up to full while the page number it shows is actually
    // changing — which is the one moment a reader is looking at it without
    // having reached for it. Re-armed rather than stacked, so a fling costs one
    // timer.
    wakeDocumentPager();
  });
}, { passive: true });

let documentPagerTimer = 0;

function wakeDocumentPager() {
  if (!el.documentPager) return;
  // classList.add is cheap when the class is absent and pointless when it is
  // present, which during a scroll is almost always — the timer below only takes
  // it off more than a second after the last event. Asked before written for the
  // same reason the indicator's text is: this runs once a frame for the whole of
  // a scroll.
  if (!el.documentPager.classList.contains("is-active")) el.documentPager.classList.add("is-active");
  clearTimeout(documentPagerTimer);
  documentPagerTimer = setTimeout(() => el.documentPager?.classList.remove("is-active"), DOCUMENT_PAGER_WAKE_MS);
}

// Long enough to read the page number after a flick has settled, short enough
// that the cluster is not simply always on for anyone reading downward.
const DOCUMENT_PAGER_WAKE_MS = 1200;

// ── Re-fitting the page, and the three ways this used to be wrong ─────────
//
// Fit-width has to be re-measured when the window changes: the whole point of
// the mode is that the page is as wide as the room there is for it. This used
// to be a bare `fitDocumentToWidth()` on every resize, which on a phone is
// three separate bugs at once.
//
//   1. fitDocumentToWidth SETS fitWidth. So a reader who had pinched to read a
//      dense figure had that zoom thrown away by any resize at all — they were
//      put back at fit-width without touching anything.
//   2. On a phone, "any resize at all" means ordinary scrolling. Showing and
//      hiding the URL bar changes the viewport height, and
//      interactive-widget=resizes-content (index.html) fires one more every
//      time a keyboard opens. None of those change the WIDTH, which is the
//      only measurement fit-width depends on.
//   3. Each one ran a full relayoutDocument(), which re-rasterises every page
//      in the render window and rebuilds its text layer — hundreds to a few
//      thousand spans a page. That is most of what "the PDF viewer is very slow
//      on mobile" was: the viewer re-rendering itself while being scrolled.
//
// So: only in fit-width mode, only when the width actually changed, and
// debounced — a drag-resize on a desktop fires this continuously. refit:true is
// relayoutDocument's own path for exactly this and re-measures the scale
// without claiming the mode.
//
// "The width actually changed" is asked of documentFittedWidth() — the width
// the page's current scale was measured against — and not of a memo kept here.
// A memo here is only ever written while the Document view is on screen, so a
// phone rotated in the notes view and switched back would be holding the
// portrait width and conclude, at landscape width, that nothing had changed.
// (openDocumentView re-fits on the way back in for the same reason; this is the
// half that covers a resize while the document is already the view.)
let documentRefitTimer = 0;

window.addEventListener("resize", () => {
  if (!documentSurfaceShown()) return;
  const width = el.documentView?.clientWidth || 0;
  if (!width || width === documentFittedWidth()) return;
  if (!isDocumentFitWidth()) return;
  clearTimeout(documentRefitTimer);
  // Holding the reader, from the position they had before the window changed —
  // see relayoutDocumentHoldingReader. Usually the scroller's ResizeObserver
  // has already done this and the width test above returns early.
  documentRefitTimer = setTimeout(() => relayoutDocumentHoldingReader({ refit: true }), DOCUMENT_REFIT_MS);
});

// Long enough that a desktop drag-resize costs one relayout rather than sixty,
// short enough that a rotation looks like it re-fitted immediately.
const DOCUMENT_REFIT_MS = 150;

// Both ways into the drawer go through openDocumentToc/closeDocumentToc
// (src/documents/pdf-outline.js) — this button and the reading rail's Contents
// row. They used to be two copies of `drawer.hidden = !open`, and both of them
// left out the `.is-open` class the drawer is actually revealed by, so the
// panel was unhidden fully transparent and off the left edge of the screen.
initDocumentLinks();
initDocumentBookmarks();
initDocumentOutlineDrag();
el.documentTocBtn?.addEventListener("click", toggleDocumentToc);
el.documentTocCloseBtn?.addEventListener("click", closeDocumentToc);
initDocumentOutlineFolding();
// Landing on a contents entry, including one whose page is not known yet.
//
// A big book's outline is resolved a chunk at a time in the background
// (resolveOutlineTail), so between opening the document and that pass reaching
// the bottom of the list there is a window where a row genuinely has no page on
// it. This used to be `if (!entry?.page) return;` — a press in that window, or
// on ANY entry past the 300-entry eager cap before it was lifted, did nothing
// whatsoever: no jump, no message, the drawer just sitting there. That is the
// "clicking a TOC entry at the bottom of a large PDF does nothing" report.
//
// So the press resolves the destination itself and then goes. The drawer closes
// only once there is somewhere to go: a broken destination leaves it open with
// that row marked, because closing the contents on a jump that did not happen
// is the same silence with an extra step.
el.documentOutlineList?.addEventListener("click", (event) => {
  const link = event.target.closest(".notes-toc-link");
  if (!link) return;
  event.preventDefault();
  const index = Number(link.dataset.outlineIndex);
  const entry = documentOutlineEntries()[index];
  if (!entry) return;
  if (entry.page) {
    // A bookmark, or a row of the reader's own contents, knows how far down
    // its page it is; the file's own rows go to the top of theirs.
    goToOutlineEntry(entry.page, entry.ratio || 0);
    return;
  }
  // One worker round trip. Unawaited on purpose — the handler cannot block —
  // and guarded inside against the document having changed underneath it.
  resolveOutlineEntryPage(index, currentPdfDocument()).then((page) => {
    if (page) goToOutlineEntry(page);
  });
});

function goToOutlineEntry(page, ratio = 0) {
  scrollToDocumentPage(page, ratio);
  // Always, unlike the notes contents, and the difference is not an oversight.
  // Above 720px the notes STAGE makes room for its drawer (the
  // .notes-stage.is-toc-open rules in styles/12-notes.css), so the drawer covers
  // nothing and a reader can walk down the list. Nothing equivalent exists here
  // and nothing should: a .pdf-page is fit to the width of its scroller, so
  // narrowing that scroller would re-rasterise every page in the render window
  // for the length of a drawer being open. It overlays at every width instead —
  // and a drawer that stayed open over the page it just took you to would be
  // hiding the thing it was asked to show.
  closeDocumentToc();
}

// Clicking outside the open drawer dismisses it. The notes drawer makes this
// conditional — it stops dismissing once the stage makes room for it, since
// clicking into the notes to read is the whole reason you opened the contents —
// and this one cannot, because it never stops covering the page (see above).
// The toggle button is excluded so its own click still toggles rather than
// close-then-reopen.
document.addEventListener("pointerdown", (event) => {
  if (!isDocumentTocOpen()) return;
  if (el.documentOutlineDrawer?.contains(event.target)) return;
  if (el.documentTocBtn?.contains(event.target)) return;
  // A row's menu and the rename/confirm dialogs it opens are the drawer's own,
  // floating over it.
  if (el.promptModal?.contains(event.target) || el.confirmModal?.contains(event.target)) return;
  if (event.target.closest?.(".pdf-context-menu")) return;
  closeDocumentToc();
});

el.documentMoreBtn?.addEventListener("click", () => {
  if (!el.documentMoreMenu) return;
  const open = el.documentMoreMenu.hidden;
  el.documentMoreMenu.hidden = !open;
  el.documentMoreBtn.setAttribute("aria-expanded", String(open));
  // One popover in this row at a time: the PDF panel hangs from the switcher.
  if (open) closePdfPanel();
  // "Notes on the page" is a MODE, so its switch has to say which way it is set
  // — and its hint has to say how many notes there are to print, because
  // pressing a toggle on an unannotated paper and seeing nothing change is the
  // same puzzle the notes ⋯ menu's own rows were rewritten to remove.
  if (open) paintPdfPageNotesButton();
  if (open) paintMarkdownPdfRows();
  // The Canvas's page rows say which of them can act on the page in view now
  // (Move up on page 1 cannot).
  if (open) refreshHandwritingBoard();
});

// "Edit markdown…" only on a PDF that keeps some (src/documents/md-pdf/): one
// made from markdown, or one with markdown pages put into it.
function paintMarkdownPdfRows() {
  const row = el.documentMoreMenu?.querySelector("[data-document-action=\"md-edit\"]");
  if (!row) return;
  const entry = deckPdfById(state.meta, openDocumentPdfId() || activePdfId(state.meta));
  row.hidden = !(entry?.md?.parts > 0);
}

// The button and the menu are direct children of #viewModeRow now (they were
// lifted out of the deleted .document-toolbar at boot), so the wrapper this used
// to test for no longer exists — the two ids are the test.
document.addEventListener("pointerdown", (event) => {
  if (!el.documentMoreMenu || el.documentMoreMenu.hidden) return;
  if (event.target.closest("#documentMoreMenu, #documentMoreBtn")) return;
  el.documentMoreMenu.hidden = true;
  el.documentMoreBtn?.setAttribute("aria-expanded", "false");
}, { capture: true, passive: true });

el.documentMoreMenu?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-document-action]");
  if (!button) return;
  const action = button.dataset.documentAction;
  // The re-attach and add-pdf rows are <label>s wrapping a file input —
  // closing the menu on its own click would remove the input before the
  // picker opened.
  if (action === "reattach" || action === "add-pdf") return;
  // A mode row stays put: flipping it and watching the switch move is the
  // feedback, and a menu that closed underneath the press would take that away.
  const staysOpen = action === "page-notes" || action === "reading-progress";
  if (!staysOpen) {
    el.documentMoreMenu.hidden = true;
    el.documentMoreBtn?.setAttribute("aria-expanded", "false");
  }
  if (action === "page-notes") {
    togglePdfPageNotes();
    return;
  }
  if (action === "reading-progress") {
    toggleReadingProgressShown();
    return;
  }
  if (action === "reading-log") {
    openReadingLog();
    return;
  }
  // Its own click listener starts and stops it (initPdfTeleprompter), as the
  // notes menu's row does; the menu only had to close.
  if (action === "teleprompter") return;
  // The notebook's rows — the paper and the tear-out. Handled by the module that
  // owns those operations rather than here, and returning true is how it says it
  // took the press.
  if (runHandwritingMenuAction(action)) return;
  if (action === "offload") await offloadCurrentDocument();
  if (action === "margins") openPdfMarginsDialog();
  if (action === "canvas-feed") openCanvasFeedDialog("pdf");
  if (action === "md-new") openMarkdownPdfDialog({ mode: "new" });
  if (action === "md-insert") openMarkdownPdfDialog({ mode: "insert" });
  if (action === "md-edit") openMarkdownPdfDialog({ mode: "edit" });
  if (action === "rename-pdf") renameCurrentPdf();
  if (action === "remove-pdf") removeCurrentPdf();
});

el.documentReattachInput?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (el.documentMoreMenu) el.documentMoreMenu.hidden = true;
  el.documentMoreBtn?.setAttribute("aria-expanded", "false");
  // Whichever PDF is on screen — not always the primary, now that a deck can
  // carry more than one.
  const pdfId = openDocumentPdfId() || activePdfId(state.meta);
  if (file) await reattachDocument(file, deckPdfById(state.meta, pdfId), pdfId);
});

el.documentAddPdfInput?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (el.documentMoreMenu) el.documentMoreMenu.hidden = true;
  el.documentMoreBtn?.setAttribute("aria-expanded", "false");
  if (file) await attachPdfToOpenDeck(file).catch(reportPdfImportCrash);
});

// The switcher opens the deck's PDF panel — switch, drag to reorder, rename,
// remove and add, all in one list (src/documents/pdf-switcher.js).
initPdfSwitcher();

function renameCurrentPdf() {
  const pdfId = openDocumentPdfId() || activePdfId(state.meta);
  const entry = deckPdfById(state.meta, pdfId);
  if (!entry) return;
  showPromptModal("Rename this PDF", "", entry.label || entry.name || "", (label) => {
    renamePdf(pdfId, label);
  }, { placeholder: entry.name || "PDF" });
}

function removeCurrentPdf() {
  const pdfId = openDocumentPdfId() || activePdfId(state.meta);
  const entry = deckPdfById(state.meta, pdfId);
  if (!entry) return;
  const rest = deckPdfs(state.meta).length > 1
    ? "Your other PDFs, notes and cards are untouched."
    : "It is this file's only PDF, so the file is left with no document — your notes and cards are untouched, and you can attach another any time.";
  showConfirmModal(
    `“${entry.label || entry.name || "This PDF"}” will be removed from this file, along with its highlights and bookmark. ${rest}`,
    () => removePdfFromDeck(pdfId),
    { confirmLabel: "Remove", danger: true }
  );
}

// "Remove from cloud" — the offload half of the finish-a-paper loop.
//
// Deliberately explicit about what stays, because the words "remove" and
// "delete" have burned people before: the highlights, the notes and the cards
// are untouched, and the device copy is untouched. What goes is the megabytes
// in the bucket, which is the only part that costs anything.
async function offloadCurrentDocument() {
  // Whichever PDF is on screen — not always the primary, now that a deck can
  // carry more than one.
  const pdfId = openDocumentPdfId() || activePdfId(state.meta);
  const pdfMeta = deckPdfById(state.meta, pdfId);
  if ((!pdfMeta?.s3Key && !pdfMeta?.path && !pdfMeta?.driveId) || pdfMeta.offloaded) {
    showToast("This document isn't in the cloud", "error");
    return false;
  }
  showConfirmModal(
    `“${pdfMeta.name || "This document"}” will be deleted from your cloud storage, freeing ${formatStorageBytes(pdfMeta.size || 0)}. Your highlights, notes and cards all stay, and so does the copy on this device — but other devices will need the file re-attached to read it.`,
    async () => {
      // Not the object itself when another deck in the library still names it
      // — the same paper in two decks is ONE object in the bucket, and
      // deleting it here would take it away from the other deck on every
      // device. This deck lets go of it all the same.
      const { removed, shared } = await deleteDocumentCopies(pdfMeta, { deckLocalId: state.localDeckId, slot: DOC_SLOT_DOC, pdfId });
      if (!removed) {
        showToast("Could not remove the document from the cloud", "error");
        return;
      }
      // The locator is kept, not cleared: it records where the bytes USED to
      // live, so an offloaded deck that is later re-uploaded lands in the same
      // place rather than accumulating a second folder. It is also what lets
      // getDocument tell "removed on purpose" from "never had one".
      state.meta = withDeckPdfs(state.meta, deckPdfs(state.meta).map((entry) => (
        entry.id === pdfId ? { ...entry, offloaded: true, at: Date.now() } : entry
      )));
      scheduleDeckAutosave();
      showToast(shared
        ? "Removed from this file's cloud copy — another file uses the same PDF, so it stays in the bucket"
        : `Removed from cloud · ${formatStorageBytes(pdfMeta.size || 0)} freed`);
    },
    { confirmLabel: "Remove", danger: true }
  );
  return true;
}
