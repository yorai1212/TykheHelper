/* ==========================================================================
   TykheHelper — Core Logic
   Supports Tykhe Discord Bot: Gift (max 5/line), Sell, Merge, Trade Compare
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEY = "tykhehelper_state_v1";

  const STAR_TIERS = {
    1: { level: 1, label: "Gray",   credits: 10,  emoji: ":1_star:" },
    2: { level: 2, label: "Green",  credits: 20,  emoji: ":2_star:" },
    3: { level: 3, label: "Blue",   credits: 40,  emoji: ":3_star:" },
    4: { level: 4, label: "Orange", credits: 80,  emoji: ":4_star:" },
    5: { level: 5, label: "Purple", credits: 160, emoji: ":5_star:" },
  };

  const CATEGORIES = [
    { name: "DC",                code: "DC" },
    { name: "Disney",            code: "D" },
    { name: "Game of Thrones",   code: "GOT" },
    { name: "Gaming",            code: "G" },
    { name: "Horror",            code: "H" },
    { name: "Lord of the Rings", code: "LOTR" },
    { name: "Marvel",            code: "M" },
    { name: "Movies",            code: "MV" },
    { name: "Mythology",         code: "MYTH" },
    { name: "Star Wars",         code: "SW" },
    { name: "Television",        code: "TV" },
    { name: "Wizarding World",   code: "HP" },
  ];

  const GIFT_MAX_PER_LINE = 5;
  const SELL_MAX_PER_LINE = 50;
  const DISCORD_MAX_CHARS = 2000;

  const DEFAULT_STATE = {
    mode: "gift",              // "gift" | "sell" | "merge"
    category: "M",
    recipient: "",
    compare: true,
    botMention: "@Tykhe#9387",
    glow: "soft",              // "soft" | "normal" | "vivid"
  };

  let state = loadState();
  let copiedLineKeys = new Set();
  let lastClearedYour = "";
  let lastClearedTheir = "";
  let resetBtnTimer = null;
  let copyAllTimer = null;

  // DOM References
  const el = {
    modeBtns:         document.querySelectorAll(".mode-btn"),
    recipientWrap:    document.getElementById("recipientWrap"),
    recipientInput:   document.getElementById("recipientInput"),
    recipientPreview: document.getElementById("recipientPreview"),
    categoryList:     document.getElementById("categoryList"),
    compareToggleBtn: document.getElementById("compareToggleBtn"),
    compareTrack:     document.getElementById("compareTrack"),
    workspace:        document.getElementById("workspace"),
    yourPanelTitle:   document.getElementById("yourPanelTitle"),
    yourMeta:         document.getElementById("yourMeta"),
    yourTextarea:     document.getElementById("yourTextarea"),
    yourParsedList:   document.getElementById("yourParsedList"),
    yourSubtotalLbl:  document.getElementById("yourSubtotalLabel"),
    yourSubtotal:     document.getElementById("yourSubtotal"),
    undoYourBtn:      document.getElementById("undoYourBtn"),
    clearYourBtn:     document.getElementById("clearYourBtn"),
    balanceBadge:     document.getElementById("balanceBadge"),
    balanceSub:       document.getElementById("balanceSub"),
    theirMeta:        document.getElementById("theirMeta"),
    theirTextarea:    document.getElementById("theirTextarea"),
    theirParsedList:  document.getElementById("theirParsedList"),
    theirSubtotal:    document.getElementById("theirSubtotal"),
    undoTheirBtn:     document.getElementById("undoTheirBtn"),
    clearTheirBtn:    document.getElementById("clearTheirBtn"),
    mergeMeta:        document.getElementById("mergeMeta"),
    mergePreviewList: document.getElementById("mergePreviewList"),
    mergeSubtotal:    document.getElementById("mergeSubtotal"),
    outputStatusPill: document.getElementById("outputStatusPill"),
    outputWarning:    document.getElementById("outputWarning"),
    commandsList:     document.getElementById("commandsList"),
    copyAllBtn:       document.getElementById("copyAllBtn"),
    resetCopiedBtn:   document.getElementById("resetCopiedBtn"),
    settingsModal:    document.getElementById("settingsModal"),
    settingsOpenBtn:  document.getElementById("settingsOpenBtn"),
    settingsCloseBtn: document.getElementById("settingsCloseBtn"),
    botMentionInput:    document.getElementById("botMentionInput"),
    resetBotMentionBtn: document.getElementById("resetBotMentionBtn"),
    glowSeg:            document.getElementById("glowSeg"),
  };

  /* -------------------- Persistence -------------------- */

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_STATE };
      const parsed = JSON.parse(raw);
      const merged = { ...DEFAULT_STATE, ...parsed };
      const validCodes = new Set(CATEGORIES.map((c) => c.code));
      if (typeof merged.category === "string") {
        const up = merged.category.toUpperCase();
        merged.category = validCodes.has(up) ? up : "M";
      } else {
        merged.category = "M";
      }
      return merged;
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  function saveState() {
    try {
      const toSave = {
        category: state.category,
        compare: state.compare,
        botMention: state.botMention,
        glow: state.glow,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch {
      // Ignore storage errors in private browsing
    }
  }

  /* -------------------- Card Parsing -------------------- */

  /**
   * Detect star rarity (1..5) from Discord Tykhe emoji strings:
   *  - <:1_star:1234567890> .. <:5_star:1234567890>
   *  - :1_star: .. :5_star:
   *  - Friendly color fallbacks: :gray_star:, :grey_star:, :green_star:, :blue_star:, :orange_star:, :purple_star:
   */
  function extractStarLevel(token) {
    const numMatch = token.match(/(?:<a?)?:([1-5])_star(?::\d+>|:)/i);
    if (numMatch) return Number(numMatch[1]);

    const colorMap = {
      gray: 1,
      grey: 1,
      common: 1,
      green: 2,
      uncommon: 2,
      blue: 3,
      rare: 3,
      orange: 4,
      legendary: 4,
      gold: 4,
      purple: 5,
      max: 5,
      mythic: 5,
    };
    const colorMatch = token.match(/(?:<a?)?:([a-z]+)_star(?::\d+>|:)/i);
    if (colorMatch && colorMap[colorMatch[1].toLowerCase()]) {
      return colorMap[colorMatch[1].toLowerCase()];
    }

    return null;
  }

  /**
   * Parses raw multi-line text pasted from Discord Tykhe bot.
   * Handles dashes inside card names (e.g. `:4_star: - Iron Man - Tony Stark - Wine Tasting - 10482911`)
   * by locating the star token at the start and the card UID after the final separator.
   */
  function parseCardList(rawText) {
    const lines = rawText.split(/\r?\n/);
    const results = [];

    lines.forEach((rawLine, index) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;

      const starLevel = extractStarLevel(trimmed);

      // Remove leading star token + separator to isolate `<character> - <uid>`
      const withoutStar = trimmed
        .replace(/^(?:<a?:[a-z0-9_]+:\d+>|:?[a-z0-9_]+_star:?)\s*[-–—|]?\s*/i, "")
        .trim();

      // Strip outer markdown wrappers like ** or ` before checking for a trailing UID after a dash/pipe
      const cleaned = withoutStar.replace(/^[`*_\s]+|[`*_\s]+$/g, "");

      // Match UID strictly after the final dash/pipe separator (numeric UIDs of any length or hyphenated UUIDs)
      let uid = null;
      let character = cleaned;

      const uuidMatch = cleaned.match(/^(.*?)\s*[-–—|]\s*[`*_]*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[`*_]*$/i);
      const numSepMatch = cleaned.match(/^(.*?)\s*[-–—|]\s*[`*_]*(\d+)[`*_]*$/);
      if (uuidMatch) {
        character = uuidMatch[1].trim();
        uid = uuidMatch[2].trim();
      } else if (numSepMatch) {
        character = numSepMatch[1].trim();
        uid = numSepMatch[2].trim();
      }

      // Remove stray markdown wrappers like ** or ` around character name
      if (character) character = character.replace(/^[`*_\s]+|[`*_\s]+$/g, "");

      const issues = [];
      if (!starLevel) issues.push("Missing star");
      if (!uid) issues.push("Missing UID");

      const tier = starLevel ? STAR_TIERS[starLevel] : null;

      results.push({
        lineIndex: index,
        raw: trimmed,
        valid: issues.length === 0,
        issues,
        star: starLevel,
        credits: tier ? tier.credits : 0,
        tierLabel: tier ? tier.label : "Unknown",
        character: character || "Unknown Card",
        uid: uid || "",
      });
    });

    // Flag duplicate UIDs so we warn the user without silently dropping cards
    const uidCounts = new Map();
    results.forEach((r) => {
      if (r.valid && r.uid) {
        uidCounts.set(r.uid, (uidCounts.get(r.uid) || 0) + 1);
      }
    });
    results.forEach((r) => {
      r.isDuplicateUid = Boolean(r.valid && r.uid && uidCounts.get(r.uid) > 1);
    });

    return results;
  }

  function findDuplicateUids(cards) {
    const counts = new Map();
    cards.forEach((c) => {
      if (c.valid && c.uid) counts.set(c.uid, (counts.get(c.uid) || 0) + 1);
    });
    return [...counts.entries()].filter(([, count]) => count > 1).map(([uid]) => uid);
  }

  function normalizeCharacterName(name) {
    return name.replace(/\s+/g, " ").trim().toLowerCase();
  }

  /**
   * Pair identical (character, star) cards for Merge (stars 1..4 only).
   */
  function computeMerges(cards) {
    const buckets = new Map();
    const skippedMax = [];
    const unpaired = [];

    for (const card of cards) {
      if (!card.valid) continue;
      if (card.star >= 5) {
        skippedMax.push(card);
        continue;
      }
      const key = `${normalizeCharacterName(card.character)}::${card.star}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(card);
    }

    const pairs = [];
    for (const group of buckets.values()) {
      for (let i = 0; i + 1 < group.length; i += 2) {
        const a = group[i];
        const b = group[i + 1];
        pairs.push({
          character: a.character,
          fromStar: a.star,
          toStar: a.star + 1,
          uidA: a.uid,
          uidB: b.uid,
        });
      }
      if (group.length % 2 === 1) {
        unpaired.push(group[group.length - 1]);
      }
    }

    return { pairs, skippedMax, unpaired };
  }

  /* -------------------- Command Formatting -------------------- */

  function formatRecipient(raw) {
    const val = raw.trim();
    if (!val) return "";
    if (/^<@!?\d{15,22}>$/.test(val)) return val;
    if (/^\d{15,22}$/.test(val)) return `<@${val}>`;
    return val.startsWith("@") ? val : `@${val}`;
  }

  function getCommandPrefix(cmdName) {
    const mention = (state.botMention || "@Tykhe#9387").trim();
    return `${mention} ${cmdName}`;
  }

  function chunkByCountAndChars(cards, maxCards, basePrefix, maxChars) {
    const chunks = [];
    let current = [];
    let currentLen = basePrefix.length;

    for (const card of cards) {
      const uid = card.uid;
      const addedLen = (current.length > 0 ? 1 : 0) + uid.length;
      if (
        current.length > 0 &&
        (current.length >= maxCards || currentLen + addedLen > maxChars)
      ) {
        chunks.push(current);
        current = [];
        currentLen = basePrefix.length;
      }
      current.push(card);
      currentLen += (current.length > 1 ? 1 : 0) + uid.length;
    }

    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  /**
   * Generates Discord command lines according to exact user format:
   * - GIFT (max 5 cards/line & 2,000 chars): `@Tykhe#9387 gift @username,category,UID,...`
   * - SELL (max 50 cards/line & 2,000 chars): `@Tykhe#9387 sell category,UID,...`
   * - MERGE (2 UIDs/line): `@Tykhe#9387 merge category,UID1,UID2`
   */
  function generateCommands(parsedCards, mergeResult) {
    const cat = state.category || "";

    if (state.mode === "gift") {
      const active = parsedCards.filter((c) => c.valid);
      if (!active.length) return [];
      const recip = formatRecipient(state.recipient);
      const prefix = getCommandPrefix("gift");
      const middle = recip ? ` ${recip},` : " ,";
      const basePrefix = `${prefix}${middle}${cat},`;
      const chunks = chunkByCountAndChars(active, GIFT_MAX_PER_LINE, basePrefix, DISCORD_MAX_CHARS);

      return chunks.map((chunk, idx) => {
        const uids = chunk.map((c) => c.uid).join(",");
        const text = `${basePrefix}${uids}`;
        return {
          key: `${idx}::${text}`,
          label: `#${idx + 1} · ${chunk.length} card${chunk.length === 1 ? "" : "s"}`,
          text,
        };
      });
    }

    if (state.mode === "sell") {
      const active = parsedCards.filter((c) => c.valid);
      if (!active.length) return [];
      const prefix = getCommandPrefix("sell");
      const basePrefix = `${prefix} ${cat},`;
      const chunks = chunkByCountAndChars(active, SELL_MAX_PER_LINE, basePrefix, DISCORD_MAX_CHARS);

      return chunks.map((chunk, idx) => {
        const uids = chunk.map((c) => c.uid).join(",");
        const text = `${basePrefix}${uids}`;
        return {
          key: `${idx}::${text}`,
          label: chunks.length > 1
            ? `#${idx + 1} · ${chunk.length} card${chunk.length === 1 ? "" : "s"}`
            : `${chunk.length} card${chunk.length === 1 ? "" : "s"}`,
          text,
        };
      });
    }

    // MERGE
    if (!mergeResult.pairs.length) return [];
    const prefix = getCommandPrefix("merge");
    return mergeResult.pairs.map((p, idx) => {
      const text = `${prefix} ${cat},${p.uidA},${p.uidB}`;
      return {
        key: `${idx}::${text}`,
        label: `#${idx + 1} · ${p.fromStar}★ → ${p.toStar}★`,
        text,
      };
    });
  }

  /* -------------------- UI Rendering -------------------- */

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderCategories() {
    el.categoryList.innerHTML = "";

    CATEGORIES.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cat-pill${state.category === cat.code ? " is-active" : ""}`;
      btn.dataset.code = cat.code;
      btn.title = `${cat.name} (${cat.code})`;
      btn.textContent = cat.name;
      btn.addEventListener("click", () => {
        if (state.category === cat.code) return;
        state.category = cat.code;
        saveState();
        renderCategories();
        updateAll();
      });
      el.categoryList.appendChild(btn);
    });
  }

  function renderParsedCards(container, cards, side) {
    if (!cards.length) {
      container.innerHTML = "";
      return;
    }

    container.innerHTML = cards
      .map((card) => {
        if (!card.valid) {
          return `
            <div class="parsed-row is-invalid">
              <div class="parsed-left">
                <span class="star-dot" style="background:rgba(251,113,133,0.22);color:#fda4af;">!</span>
                <div class="parsed-info">
                  <div class="parsed-name">${escapeHtml(card.raw)}</div>
                  <div class="parsed-uid">Line ${card.lineIndex + 1}</div>
                </div>
              </div>
              <div class="parsed-right">
                <span class="row-tag warn">${escapeHtml(card.issues.join(" · "))}</span>
                <button type="button" class="row-remove" data-remove-side="${side}" data-line="${card.lineIndex}" title="Remove line">✕</button>
              </div>
            </div>
          `;
        }

        const dupClass = card.isDuplicateUid ? " is-dup" : "";
        const dupTag = card.isDuplicateUid
          ? `<span class="row-tag dup" title="This UID appears more than once in this box">Duplicate UID</span>`
          : "";

        return `
          <div class="parsed-row${dupClass}">
            <div class="parsed-left">
              <span class="star-dot rarity-${card.star}">${card.star}★</span>
              <div class="parsed-info">
                <div class="parsed-name" title="${escapeHtml(card.character)}">${escapeHtml(card.character)}</div>
                <div class="parsed-uid">${escapeHtml(card.uid)}</div>
              </div>
            </div>
            <div class="parsed-right">
              ${dupTag}
              <span class="rarity-pill rarity-${card.star}">${card.credits}★</span>
              <button type="button" class="row-remove" data-remove-side="${side}" data-line="${card.lineIndex}" title="Remove line">✕</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderMergePreview(mergeResult) {
    const { pairs, skippedMax, unpaired } = mergeResult;
    el.mergeMeta.textContent = `— ${pairs.length} Merge${pairs.length === 1 ? "" : "s"} Ready`;
    el.mergeSubtotal.textContent = `${pairs.length} Pair${pairs.length === 1 ? "" : "s"} (${pairs.length * 2} cards)`;

    if (!pairs.length && !skippedMax.length && !unpaired.length) {
      el.mergePreviewList.innerHTML = `<div class="empty-hint">Paste duplicate same-star cards (1★–4★) on the left to automatically pair them for merging.</div>`;
      return;
    }

    const parts = [];
    pairs.forEach((p) => {
      const fromTier = STAR_TIERS[p.fromStar];
      const toTier = STAR_TIERS[p.toStar];
      parts.push(`
        <div class="merge-pair-row">
          <div class="parsed-info">
            <div class="parsed-name">${escapeHtml(p.character)}</div>
            <div class="parsed-uid">${escapeHtml(p.uidA)} + ${escapeHtml(p.uidB)}</div>
          </div>
          <div class="parsed-right">
            <span class="rarity-pill rarity-${p.fromStar}">2× ${fromTier.credits}★</span>
            <span class="merge-arrow">→</span>
            <span class="rarity-pill rarity-${p.toStar}">${toTier.credits}★</span>
          </div>
        </div>
      `);
    });

    if (skippedMax.length) {
      parts.push(`<div class="empty-hint" style="padding:10px;">Skipped <strong>${skippedMax.length}</strong> max-tier Purple (160★) card${skippedMax.length === 1 ? "" : "s"} — 5★ cards cannot merge further.</div>`);
    }

    if (unpaired.length) {
      parts.push(`<div class="empty-hint" style="padding:10px;"><strong>${unpaired.length}</strong> card${unpaired.length === 1 ? "" : "s"} had no matching same-star twin and were left out.</div>`);
    }

    el.mergePreviewList.innerHTML = parts.join("");
  }

  function resetCopyAllButton() {
    clearTimeout(copyAllTimer);
    copyAllTimer = null;
    el.copyAllBtn.textContent = "Copy All";
  }

  function renderCommands(commands, dupWarnings) {
    const activeCat = CATEGORIES.find((c) => c.code === state.category);
    const hasMissingCat = !activeCat && commands.length > 0;

    // Show duplicate UID warning if present (without altering/removing the user's cards)
    if (dupWarnings && dupWarnings.length) {
      el.outputWarning.classList.remove("is-hidden");
      el.outputWarning.textContent = dupWarnings.join(" · ");
    } else {
      el.outputWarning.classList.add("is-hidden");
      el.outputWarning.textContent = "";
    }

    // Prune stale copied keys that no longer match any current command
    const activeKeySet = new Set(commands.map((c) => c.key));
    for (const k of [...copiedLineKeys]) {
      if (!activeKeySet.has(k)) copiedLineKeys.delete(k);
    }

    if (!commands.length) {
      el.outputStatusPill.className = "status-pill";
      el.outputStatusPill.textContent = "0 lines";
      el.copyAllBtn.style.display = "none";
      el.resetCopiedBtn.style.display = "none";
      resetCopyAllButton();

      let hint = `Paste cards above to generate sell command(s) (max 50 cards or 2,000 characters per line — more than 50 cards will split into 2 or more sell commands).`;
      if (state.mode === "gift") {
        hint = `Paste cards above to generate gift command(s) (5 cards max per line).`;
      } else if (state.mode === "merge") {
        hint = `Paste at least <strong>2 identical cards of the same star (1★–4★)</strong> to generate merge command(s).`;
      }
      el.commandsList.innerHTML = `<div class="empty-hint">${hint}</div>`;
      return;
    }

    const lineWord = commands.length === 1 ? "line" : "lines";
    const limitNote =
      state.mode === "gift"
        ? " · max 5/line"
        : state.mode === "sell"
          ? " · max 50 cards / 2,000 chars per line"
          : " · 2/pair";

    el.outputStatusPill.className = hasMissingCat ? "status-pill is-warn" : "status-pill";
    el.outputStatusPill.textContent = hasMissingCat
      ? `${commands.length} ${lineWord} — select a category!`
      : `${commands.length} ${lineWord}${limitNote}`;

    el.copyAllBtn.style.display = commands.length > 1 ? "inline-flex" : "none";
    el.resetCopiedBtn.style.display = copiedLineKeys.size > 0 ? "inline-flex" : "none";

    el.commandsList.innerHTML = commands
      .map((cmd, idx) => {
        const isDone = copiedLineKeys.has(cmd.key);
        return `
          <div class="glass-inset command-row${isDone ? " is-copied" : ""}" data-cmd-idx="${idx}">
            <div class="command-meta-code">
              <span class="line-badge">${escapeHtml(cmd.label)}</span>
              <code class="command-code">${escapeHtml(cmd.text)}</code>
            </div>
            <button type="button" class="btn-neon-pink copy-line-btn${isDone ? " is-done" : ""}" data-copy-idx="${idx}">
              ${isDone ? "✓ Copied" : "Copy"}
            </button>
          </div>
        `;
      })
      .join("");

    // Bind copy buttons
    el.commandsList.querySelectorAll("[data-copy-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.copyIdx);
        const cmd = commands[idx];
        if (!cmd) return;
        await copyToClipboard(cmd.text);
        copiedLineKeys.add(cmd.key);
        renderCommands(commands, dupWarnings);
      });
    });

    el.copyAllBtn.onclick = async () => {
      const joined = commands.map((c) => c.text).join("\n");
      await copyToClipboard(joined);
      commands.forEach((c) => copiedLineKeys.add(c.key));
      renderCommands(commands, dupWarnings);
      el.copyAllBtn.textContent = "✓ Copied All!";
      clearTimeout(copyAllTimer);
      copyAllTimer = setTimeout(() => {
        el.copyAllBtn.textContent = "Copy All";
        copyAllTimer = null;
      }, 2000);
    };
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {
      // Fall through to execCommand fallback
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  function removeLineFromTextarea(textarea, lineIndex) {
    const lines = textarea.value.split(/\r?\n/);
    lines.splice(lineIndex, 1);
    textarea.value = lines.join("\n");
    updateAll();
  }

  function updateHeaderTierCounts(cards) {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    cards.forEach((c) => {
      if (c.valid && counts[c.star] !== undefined) {
        counts[c.star] += 1;
      }
    });
    for (let t = 1; t <= 5; t++) {
      const span = document.getElementById(`countTier${t}`);
      if (span) span.textContent = counts[t] > 0 ? `×${counts[t]}` : "";
    }
  }

  function updateLayoutState() {
    // Mode active buttons
    el.modeBtns.forEach((btn) => {
      const active = btn.dataset.mode === state.mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    const isGift = state.mode === "gift";
    const isMerge = state.mode === "merge";

    // Recipient field only applies to Gift (visibility keeps layout locked with zero jump)
    el.recipientWrap.classList.toggle("is-hidden", !isGift);
    el.recipientInput.disabled = !isGift;

    // Compare toggle only applies to Gift
    el.compareToggleBtn.classList.toggle("is-hidden", !isGift);
    el.compareToggleBtn.disabled = !isGift;
    el.compareTrack.classList.toggle("is-on", state.compare);
    el.compareToggleBtn.setAttribute("aria-pressed", String(state.compare));

    // Workspace grid layout
    const yourExamples = [
      ":4_star: - Scarlet Witch (Wanda Maximoff) - Destiny - 4521",
      ":3_star: - Peter Parker - Cemetery - 1522",
      ":3_star: - Thanos - Battle of Titan - 18088",
    ].join("\n");

    el.workspace.classList.remove("is-single", "is-merge-view");
    if (isMerge) {
      el.workspace.classList.add("is-merge-view");
      el.yourPanelTitle.textContent = "Card List to Merge";
      el.yourSubtotalLbl.textContent = "Total Card Value";
      el.yourTextarea.placeholder = `Cards you want to merge:\n${yourExamples}`;
    } else if (!isGift || !state.compare) {
      el.workspace.classList.add("is-single");
      el.yourPanelTitle.textContent = isGift ? "Card List to Gift" : "Card List to Sell";
      el.yourSubtotalLbl.textContent = isGift ? "Gift Total" : "Sell Payout";
      el.yourTextarea.placeholder = `${isGift ? "Cards they want (from you):" : "Cards you want to sell:"}\n${yourExamples}`;
    } else {
      el.yourPanelTitle.textContent = "Your Cards";
      el.yourSubtotalLbl.textContent = "Your Subtotal";
      el.yourTextarea.placeholder = `Cards they want (from you):\n${yourExamples}`;
    }

    // Recipient live mention preview + space warning
    const rawRecip = state.recipient.trim();
    const formattedRecip = formatRecipient(rawRecip);
    const hasSpaces = /\s/.test(rawRecip);
    el.recipientPreview.classList.toggle("is-warn", hasSpaces);
    el.recipientPreview.textContent = hasSpaces
      ? "⚠ No spaces in username"
      : formattedRecip
        ? `→ ${formattedRecip}`
        : "";

    // Glow setting
    document.body.dataset.glow = state.glow || "soft";
  }

  function updateAll() {
    updateLayoutState();

    const yourCards = parseCardList(el.yourTextarea.value);
    const yourActive = yourCards.filter((c) => c.valid);
    const yourCredits = yourActive.reduce((sum, c) => sum + c.credits, 0);

    el.yourMeta.textContent = `— ${yourActive.length} Card${yourActive.length === 1 ? "" : "s"} · ${yourCredits} Credits`;
    el.yourSubtotal.textContent = `${yourCredits} Credits`;
    renderParsedCards(el.yourParsedList, yourCards, "your");
    updateHeaderTierCounts(yourCards);

    // Their side (Compare mode)
    const rawTheir = parseCardList(el.theirTextarea.value);
    const theirValid = rawTheir.filter((c) => c.valid);
    const theirCredits = theirValid.reduce((sum, c) => sum + c.credits, 0);

    el.theirMeta.textContent = `— ${theirValid.length} Card${theirValid.length === 1 ? "" : "s"} · ${theirCredits} Credits`;
    el.theirSubtotal.textContent = `${theirCredits} Credits`;
    renderParsedCards(el.theirParsedList, rawTheir, "their");

    // Balance badge & subtotal color highlights (Compare mode only)
    el.yourSubtotal.classList.remove("is-low", "is-high", "is-equal");
    el.theirSubtotal.classList.remove("is-low", "is-high", "is-equal");

    const compareActive = state.mode === "gift" && state.compare;
    if (yourCredits === 0 && theirCredits === 0) {
      el.balanceBadge.className = "balance-badge is-empty";
      el.balanceBadge.textContent = "Paste both sides";
      el.balanceSub.textContent = "Equal stars = Fair trade";
    } else if (yourCredits === theirCredits) {
      el.balanceBadge.className = "balance-badge is-balanced";
      el.balanceBadge.textContent = `✓ Balanced (${yourCredits} vs ${theirCredits})`;
      el.balanceSub.textContent = "Fair trade · Equal value";
      if (compareActive) {
        el.yourSubtotal.classList.add("is-equal");
        el.theirSubtotal.classList.add("is-equal");
      }
    } else {
      const diff = yourCredits - theirCredits;
      const absDiff = Math.abs(diff);
      el.balanceBadge.className = "balance-badge is-unbalanced";
      el.balanceBadge.textContent = `≠ Unbalanced (${yourCredits} vs ${theirCredits})`;
      el.balanceSub.textContent =
        diff > 0
          ? `They need to give you ${absDiff} more credits`
          : `You need to give them ${absDiff} more credits`;
      if (compareActive) {
        if (diff > 0) {
          el.yourSubtotal.classList.add("is-high");
          el.theirSubtotal.classList.add("is-low");
        } else {
          el.yourSubtotal.classList.add("is-low");
          el.theirSubtotal.classList.add("is-high");
        }
      }
    }

    // Merge computation
    const mergeResult = computeMerges(yourCards);
    if (state.mode === "merge") {
      renderMergePreview(mergeResult);
    }

    // Duplicate UID warnings (warn only, without auto-removing cards)
    const dupWarnings = [];
    const yourDups = findDuplicateUids(yourCards);
    if (yourDups.length) {
      const list = yourDups.slice(0, 4).join(", ") + (yourDups.length > 4 ? "…" : "");
      if (state.mode === "merge") {
        dupWarnings.push(`⚠ Duplicate UID${yourDups.length > 1 ? "s" : ""} in your list (${list}) — a duplicate card may pair with itself.`);
      } else {
        dupWarnings.push(`⚠ Duplicate UID${yourDups.length > 1 ? "s" : ""} in your list (${list}) — check that you didn't paste the same card twice.`);
      }
    }
    if (compareActive) {
      const theirDups = findDuplicateUids(rawTheir);
      if (theirDups.length) {
        const list = theirDups.slice(0, 4).join(", ") + (theirDups.length > 4 ? "…" : "");
        dupWarnings.push(`⚠ Duplicate UID${theirDups.length > 1 ? "s" : ""} in Their Cards (${list}).`);
      }
    }

    // Commands
    const commands = generateCommands(yourCards, mergeResult);
    renderCommands(commands, dupWarnings);
  }

  /* -------------------- Settings Modal -------------------- */

  function syncSettingsUI() {
    el.botMentionInput.value = state.botMention;
    el.resetBotMentionBtn.classList.toggle("is-dirty", state.botMention.trim() !== DEFAULT_STATE.botMention);

    el.glowSeg.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.glow === state.glow);
    });
  }

  function openSettings() {
    syncSettingsUI();
    el.settingsModal.classList.remove("is-hidden");
  }

  function closeSettings() {
    el.settingsModal.classList.add("is-hidden");
  }

  /* -------------------- Event Listeners -------------------- */

  function syncUndoButtons() {
    el.undoYourBtn.classList.toggle("is-hidden", !lastClearedYour);
    el.undoTheirBtn.classList.toggle("is-hidden", !lastClearedTheir);
  }

  function bindEvents() {
    el.modeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mode = btn.dataset.mode;
        copiedLineKeys.clear();
        resetCopyAllButton();
        updateAll();
      });
    });

    el.recipientInput.value = state.recipient;
    el.recipientInput.addEventListener("input", (e) => {
      state.recipient = e.target.value;
      updateAll();
    });

    el.compareToggleBtn.addEventListener("click", () => {
      if (state.mode !== "gift") return;
      state.compare = !state.compare;
      saveState();
      updateAll();
    });

    el.yourTextarea.addEventListener("input", () => {
      if (el.yourTextarea.value.trim()) {
        lastClearedYour = "";
        syncUndoButtons();
      }
      copiedLineKeys.clear();
      updateAll();
    });

    el.theirTextarea.addEventListener("input", () => {
      if (el.theirTextarea.value.trim()) {
        lastClearedTheir = "";
        syncUndoButtons();
      }
      updateAll();
    });

    el.clearYourBtn.addEventListener("click", () => {
      if (el.yourTextarea.value.trim()) {
        lastClearedYour = el.yourTextarea.value;
      }
      el.yourTextarea.value = "";
      copiedLineKeys.clear();
      syncUndoButtons();
      updateAll();
    });

    el.undoYourBtn.addEventListener("click", () => {
      if (!lastClearedYour) return;
      el.yourTextarea.value = lastClearedYour;
      lastClearedYour = "";
      copiedLineKeys.clear();
      syncUndoButtons();
      updateAll();
    });

    el.clearTheirBtn.addEventListener("click", () => {
      if (el.theirTextarea.value.trim()) {
        lastClearedTheir = el.theirTextarea.value;
      }
      el.theirTextarea.value = "";
      syncUndoButtons();
      updateAll();
    });

    el.undoTheirBtn.addEventListener("click", () => {
      if (!lastClearedTheir) return;
      el.theirTextarea.value = lastClearedTheir;
      lastClearedTheir = "";
      syncUndoButtons();
      updateAll();
    });

    el.resetCopiedBtn.addEventListener("click", () => {
      copiedLineKeys.clear();
      resetCopyAllButton();
      updateAll();
    });

    // Delegate row removal clicks
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-side]");
      if (!btn) return;
      const side = btn.dataset.removeSide;
      const idx = Number(btn.dataset.line);
      removeLineFromTextarea(side === "your" ? el.yourTextarea : el.theirTextarea, idx);
    });

    // Settings Modal
    el.settingsOpenBtn.addEventListener("click", openSettings);
    el.settingsCloseBtn.addEventListener("click", closeSettings);
    el.settingsModal.addEventListener("click", (e) => {
      if (e.target === el.settingsModal) closeSettings();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !el.settingsModal.classList.contains("is-hidden")) {
        closeSettings();
      }
    });

    el.botMentionInput.addEventListener("input", (e) => {
      const raw = e.target.value;
      clearTimeout(resetBtnTimer);
      resetBtnTimer = null;
      el.resetBotMentionBtn.classList.remove("is-done");
      el.resetBotMentionBtn.textContent = "↺ Reset";
      state.botMention = raw.trim() || DEFAULT_STATE.botMention;
      el.resetBotMentionBtn.classList.toggle("is-dirty", raw.trim() !== DEFAULT_STATE.botMention);
      saveState();
      updateAll();
    });

    el.resetBotMentionBtn.addEventListener("click", () => {
      state.botMention = DEFAULT_STATE.botMention;
      el.botMentionInput.value = DEFAULT_STATE.botMention;
      el.resetBotMentionBtn.classList.remove("is-dirty");
      el.resetBotMentionBtn.classList.add("is-done");
      el.resetBotMentionBtn.textContent = "✓ Reset";
      saveState();
      updateAll();
      clearTimeout(resetBtnTimer);
      resetBtnTimer = setTimeout(() => {
        el.resetBotMentionBtn.classList.remove("is-done");
        el.resetBotMentionBtn.textContent = "↺ Reset";
      }, 2000);
    });

    el.glowSeg.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.glow = btn.dataset.glow;
        saveState();
        syncSettingsUI();
        updateAll();
      });
    });
  }

  /* -------------------- Init -------------------- */

  renderCategories();
  bindEvents();
  syncSettingsUI();
  updateAll();
})();
