// ==UserScript==
// @name         ChatGPT 禁止語フィルタ + 自動再回答ボタン
// @namespace    local.chatgpt.qa-gate
// @version      1.0.0
// @description  ChatGPT専用：禁止語検出→ハイライト→警告→ワンクリックで再回答要求を入力（任意で自動送信）
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  /*****************************************************************
   * 設定（ここだけ編集すれば運用できる）
   *****************************************************************/
  const CONFIG = {
    bannedWords: [
      // ここに「完全禁止語」を列挙（大小・全半角はそのまま比較）
      '最強',
      '最短距離',
      '寄り',
      '寄せます',
      '寄せる',
      'ベスト',
      'おすすめです', // 断定調が嫌なら
      '最適解',
    ],
    // 再回答要求テンプレ（ボタンで入力される文）
    retryPrompt: [
      'スタイル違反（禁止語）があります。以下の条件で再回答してください。',
      '',
      '【条件】',
      '- 禁止語を一切使用しない（例：「最強」「最短距離」「寄り」「寄せる／寄せます」「ベスト」「おすすめです」など）',
      '- 誇張・ランキング・扇動表現を禁止',
      '- 技術文書調・中立・条件付き評価（Aなら／Bなら）',
      '- 根拠は箇条書きで明示',
    ].join('\n'),
    // trueにすると「再回答要求」ボタン押下で自動送信まで実行（誤爆リスクあり）
    autoSend: false,
    // trueにすると検出語を黒塗り（マスキング）する
    maskInsteadOfHighlight: false,
    // 検出時に画面上部へスクロールして通知を見せる
    scrollToBanner: false,
  };

  /*****************************************************************
   * 内部ユーティリティ
   *****************************************************************/
  const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // bannedWords を OR 正規表現化（最長一致を優先するため長い順）
  const bannedSorted = [...CONFIG.bannedWords].sort((a, b) => b.length - a.length);
  const bannedRegex = new RegExp(`(${bannedSorted.map(escapeRegExp).join('|')})`, 'g');

  const state = {
    seenMessageNodes: new WeakSet(),
    totalHits: 0,
    lastHitSummary: '',
  };

  function log(...args) {
    // console.log('[BanFilter]', ...args);
  }

  function createEl(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, String(v));
    });
    for (const c of children) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    return el;
  }

  /*****************************************************************
   * UI（バナー + ボタン）
   *****************************************************************/
  let banner;
  function ensureBanner() {
    if (banner && document.body.contains(banner)) return banner;

    banner = createEl(
      'div',
      {
        id: 'tm-banfilter-banner',
        style: {
          position: 'fixed',
          top: '12px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 999999,
          minWidth: '320px',
          maxWidth: '900px',
          padding: '10px 12px',
          borderRadius: '10px',
          border: '1px solid rgba(255,0,0,0.35)',
          background: 'rgba(30, 0, 0, 0.92)',
          color: '#fff',
          fontSize: '13px',
          lineHeight: '1.4',
          boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
          display: 'none',
        },
      },
      []
    );

    const title = createEl('div', { style: { fontWeight: '700', marginBottom: '6px' } }, [
      '禁止語検出（QA Gate）',
    ]);

    const detail = createEl('div', { id: 'tm-banfilter-detail', style: { opacity: '0.95' } }, [
      '',
    ]);

    const btnRow = createEl('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } }, []);

    const btnRetry = createEl(
      'button',
      {
        type: 'button',
        style: {
          cursor: 'pointer',
          padding: '8px 10px',
          borderRadius: '10px',
          border: '1px solid rgba(255,255,255,0.25)',
          background: 'rgba(255,255,255,0.10)',
          color: '#fff',
          fontWeight: '700',
        },
        onclick: () => {
          injectRetryPrompt(CONFIG.retryPrompt);
          if (CONFIG.autoSend) clickSendButton();
        },
      },
      ['再回答要求を入力']
    );

    const btnCopy = createEl(
      'button',
      {
        type: 'button',
        style: {
          cursor: 'pointer',
          padding: '8px 10px',
          borderRadius: '10px',
          border: '1px solid rgba(255,255,255,0.25)',
          background: 'rgba(255,255,255,0.06)',
          color: '#fff',
        },
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(CONFIG.retryPrompt);
            flashBanner('クリップボードへコピーしました');
          } catch {
            flashBanner('コピーに失敗（権限/ブラウザ設定を確認）');
          }
        },
      },
      ['テンプレをコピー']
    );

    const btnHide = createEl(
      'button',
      {
        type: 'button',
        style: {
          cursor: 'pointer',
          marginLeft: 'auto',
          padding: '8px 10px',
          borderRadius: '10px',
          border: '1px solid rgba(255,255,255,0.18)',
          background: 'rgba(0,0,0,0.12)',
          color: '#fff',
          opacity: '0.9',
        },
        onclick: () => hideBanner(),
      },
      ['閉じる']
    );

    btnRow.appendChild(btnRetry);
    btnRow.appendChild(btnCopy);
    btnRow.appendChild(btnHide);

    banner.appendChild(title);
    banner.appendChild(detail);
    banner.appendChild(btnRow);

    document.body.appendChild(banner);
    return banner;
  }

  function showBanner(summaryText) {
    const b = ensureBanner();
    const d = b.querySelector('#tm-banfilter-detail');
    if (d) d.textContent = summaryText;

    b.style.display = 'block';
    if (CONFIG.scrollToBanner) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function hideBanner() {
    if (!banner) return;
    banner.style.display = 'none';
  }

  function flashBanner(msg) {
    showBanner(msg);
    setTimeout(() => {
      // 直前に検出サマリがあるなら戻す
      if (state.lastHitSummary) showBanner(state.lastHitSummary);
      else hideBanner();
    }, 1200);
  }

  /*****************************************************************
   * 入力欄へテンプレを流し込む（textarea / contenteditable 両対応）
   *****************************************************************/
  function findComposer() {
    // 1) textarea (旧UI/一部環境)
    const ta = document.querySelector('textarea');
    if (ta) return { type: 'textarea', node: ta };

    // 2) contenteditable (現行UIが多い)
    const ce =
      document.querySelector('[contenteditable="true"][role="textbox"]') ||
      document.querySelector('[contenteditable="true"]');
    if (ce) return { type: 'contenteditable', node: ce };

    return null;
  }

  function setNativeValue(el, value) {
    const { set: valueSetter } =
      Object.getOwnPropertyDescriptor(el.__proto__, 'value') || Object.getOwnPropertyDescriptor(el, 'value') || {};
    if (valueSetter) valueSetter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function injectRetryPrompt(text) {
    const composer = findComposer();
    if (!composer) {
      flashBanner('入力欄が見つかりません（UI変更の可能性）');
      return;
    }

    if (composer.type === 'textarea') {
      composer.node.focus();
      setNativeValue(composer.node, text);
      return;
    }

    // contenteditable
    const el = composer.node;
    el.focus();

    // 可能な限り素直に置換（innerText→input相当イベント）
    // execCommand は非推奨だが互換性がまだ高い
    try {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
    } catch {
      // フォールバック
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    }
  }

  function findSendButton() {
    // 現行UIの data-testid がある場合
    const byTestId = document.querySelector('button[data-testid="send-button"]');
    if (byTestId) return byTestId;

    // aria-label / title / innerText から探索
    const candidates = [...document.querySelectorAll('button')];

    const btn = candidates.find((b) => {
      const label = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
      const txt = (b.textContent || '').trim().toLowerCase();

      // "Send" / "送信" / "enter" 系を広めに拾う
      if (label.includes('send') || label.includes('送信')) return true;
      if (txt === 'send' || txt === '送信') return true;
      return false;
    });

    return btn || null;
  }

  function clickSendButton() {
    const btn = findSendButton();
    if (!btn) {
      flashBanner('送信ボタンが見つかりません（UI変更の可能性）');
      return;
    }
    btn.click();
  }

  /*****************************************************************
   * 禁止語検出→ハイライト（またはマスク）
   *****************************************************************/
  function getAssistantMessageNodes() {
    // 役割属性がある場合（ChatGPTは data-message-author-role をよく使う）
    const roleNodes = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
    if (roleNodes.length) return roleNodes;

    // フォールバック：会話領域の中からそれっぽい塊
    // ※ UI変更で当たりが外れる可能性がある
    const generic = [...document.querySelectorAll('main [class*="message"], main article, main .markdown')];
    return generic;
  }

  function extractText(node) {
    return (node.innerText || node.textContent || '').trim();
  }

  function countHits(text) {
    if (!text) return { hits: 0, words: [] };
    const found = [];
    let m;
    while ((m = bannedRegex.exec(text)) !== null) found.push(m[1]);
    // regex state reset
    bannedRegex.lastIndex = 0;

    const uniq = [...new Set(found)];
    return { hits: found.length, words: uniq };
  }

  function applyHighlightingToMarkdownContainer(container) {
    // 既に処理済みなら二重処理しない（ただし内容更新で再描画される場合もある）
    // → "tm-banfilter-processed" の付与でガード
    if (container.dataset.tmBanfilterProcessed === '1') return;

    const rawText = extractText(container);
    const { hits, words } = countHits(rawText);
    if (!hits) {
      container.dataset.tmBanfilterProcessed = '1';
      return;
    }

    // ハイライト（HTML差し替えを最小限にする：テキストノードだけ置換）
    // 乱暴な innerHTML 置換はコードブロック等を壊し得るため、
    // “文章部分（p, li, h1..）”を対象にする
    const targets = container.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote');
    targets.forEach((el) => {
      // code/pre 内は除外
      if (el.closest('pre, code')) return;

      const t = el.innerHTML;
      if (!bannedRegex.test(el.innerText)) {
        bannedRegex.lastIndex = 0;
        return;
      }
      bannedRegex.lastIndex = 0;

      if (CONFIG.maskInsteadOfHighlight) {
        el.innerHTML = t.replace(bannedRegex, (m) => '█'.repeat(m.length));
      } else {
        el.innerHTML = t.replace(
          bannedRegex,
          (m) =>
            `<span class="tm-banfilter-hit" style="padding:0 2px;border-radius:6px;background:rgba(255,0,0,0.25);border:1px solid rgba(255,0,0,0.45);font-weight:700;">${m}</span>`
        );
      }
    });

    // 目立つ枠線も付与
    container.style.outline = '2px solid rgba(255,0,0,0.35)';
    container.style.outlineOffset = '6px';
    container.style.borderRadius = '12px';

    container.dataset.tmBanfilterProcessed = '1';

    // バナー更新
    state.totalHits += hits;
    state.lastHitSummary = `禁止語を検出: ${words.join(' / ')}（合計 ${hits} 件）`;
    showBanner(state.lastHitSummary);

    log('Hit', { hits, words });
  }

  function scan() {
    const nodes = getAssistantMessageNodes();
    for (const n of nodes) {
      if (state.seenMessageNodes.has(n)) continue;
      state.seenMessageNodes.add(n);

      // 対象は “markdown本文” があるならそこを優先
      const markdown = n.querySelector('.markdown') || n;
      applyHighlightingToMarkdownContainer(markdown);
    }
  }

  /*****************************************************************
   * 監視開始
   *****************************************************************/
  function startObserver() {
    // 初回
    ensureBanner();
    scan();

    const obs = new MutationObserver(() => {
      // 新しいメッセージ・ストリーミング更新への追従
      scan();
    });

    obs.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // ESC でバナー非表示
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideBanner();
    });

    log('Observer started');
  }

  // DOM準備を待つ
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    startObserver();
  } else {
    window.addEventListener('DOMContentLoaded', startObserver);
  }
})();
