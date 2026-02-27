// ==UserScript==
// @name         ChatGPT Enter->Shift+Enter Newline, Ctrl+Enter Send (Event Replay)
// @namespace    local
// @version      6.0
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  // ===== CONFIG（送信キーはここで変更） =====
  const SEND = { key: "Enter", ctrl: true, shift: false, alt: false, meta: false }; // Ctrl+Enter
  const ENTER_REMAP_TO_SHIFT_ENTER = true; // Enter単体を Shift+Enter に置換して改行
  // ========================================

  // 再送による無限ループ防止
  let replaying = false;

  const isEditorNode = (n) => {
    if (!n) return false;
    if (n.tagName === "TEXTAREA") return true;
    return !!(n.getAttribute && n.getAttribute("contenteditable") === "true");
  };

  const findEditorFromEvent = (e) => {
    const path = (typeof e.composedPath === "function") ? e.composedPath() : [];
    for (const n of path) if (isEditorNode(n)) return n;
    const a = document.activeElement;
    return isEditorNode(a) ? a : null;
  };

  const matchSend = (e) =>
    e.key === SEND.key &&
    e.ctrlKey === SEND.ctrl &&
    e.shiftKey === SEND.shift &&
    e.altKey === SEND.alt &&
    e.metaKey === SEND.meta;

  const clickSend = () => {
    const btn =
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[aria-label*="Send"]') ||
      document.querySelector('button[aria-label*="送信"]');
    if (btn) btn.click();
  };

  const dispatchShiftEnter = (editor) => {
    // できるだけ「本物っぽい」イベントを投げる
    const base = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      bubbles: true,
      cancelable: true,
      composed: true,
    };

    // keydown -> keypress -> keyup を順に投げる（実装によって必要な場合がある）
    editor.dispatchEvent(new KeyboardEvent("keydown", base));
    editor.dispatchEvent(new KeyboardEvent("keypress", base));
    editor.dispatchEvent(new KeyboardEvent("keyup", base));
  };

  document.addEventListener("keydown", (e) => {
    if (replaying) return;

    const editor = findEditorFromEvent(e);
    if (!editor) return;

    // Enter単体 → Shift+Enter を再送して改行させる
    if (
      ENTER_REMAP_TO_SHIFT_ENTER &&
      e.key === "Enter" &&
      !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey
    ) {
      // ここでChatGPT側の Enter 送信処理を確実に止める
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();

      replaying = true;
      try {
        dispatchShiftEnter(editor);
      } finally {
        // 同期で戻す（keydownだけならこれで十分なケースが多い）
        replaying = false;
      }
      return;
    }

    // Ctrl+Enter（等） → 送信
    if (matchSend(e)) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      clickSend();
    }
  }, true);

})();
