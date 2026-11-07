// Shared by the content script, background worker, options page and popup.
globalThis.VIMNAV = (() => {
  const DEFAULT_SETTINGS = {
    scrollStep: 60,
    smoothScroll: true,
    hintChars: 'sadfjklewcmpgh',
    searchEngine: 'https://www.google.com/search?q=%s',
    searchKeywords: [
      'g: https://www.google.com/search?q=%s Google',
      'd: https://duckduckgo.com/?q=%s DuckDuckGo',
      'w: https://en.wikipedia.org/w/index.php?search=%s Wikipedia',
      'y: https://www.youtube.com/results?search_query=%s YouTube',
      'gh: https://github.com/search?q=%s GitHub',
    ].join('\n'),
    // One rule per line: "<url glob> [keys to pass through]". No keys = fully disabled.
    excludedUrls: '*://mail.google.com/*',
    // Lines like "map <key> <command>", "unmap <key>", "unmapAll".
    mappings: '',
  };

  // name, group, description, default keys
  const C = (name, group, desc, keys = []) => ({ name, group, desc, keys });
  const PAGE = 'Navigating the page';
  const OMNI = 'Using the omnibar';
  const FIND = 'Find';
  const HIST = 'History';
  const TABS = 'Tabs';
  const MISC = 'Miscellaneous';

  const COMMANDS = [
    C('scrollDown', PAGE, 'Scroll down', ['j', '<c-e>']),
    C('scrollUp', PAGE, 'Scroll up', ['k', '<c-y>']),
    C('scrollLeft', PAGE, 'Scroll left', ['h']),
    C('scrollRight', PAGE, 'Scroll right', ['l']),
    C('scrollHalfDown', PAGE, 'Scroll half a page down', ['d']),
    C('scrollHalfUp', PAGE, 'Scroll half a page up', ['u']),
    C('scrollPageDown', PAGE, 'Scroll a full page down'),
    C('scrollPageUp', PAGE, 'Scroll a full page up'),
    C('scrollToTop', PAGE, 'Scroll to the top', ['gg']),
    C('scrollToBottom', PAGE, 'Scroll to the bottom', ['G']),
    C('scrollToLeft', PAGE, 'Scroll all the way left', ['zH']),
    C('scrollToRight', PAGE, 'Scroll all the way right', ['zL']),
    C('reload', PAGE, 'Reload the page', ['r']),
    C('hardReload', PAGE, 'Reload, bypassing the cache'),
    C('copyUrl', PAGE, 'Copy the page URL', ['yy']),
    C('openClipboard', PAGE, 'Open the clipboard URL', ['p']),
    C('openClipboardNewTab', PAGE, 'Open the clipboard URL in a new tab', ['P']),
    C('goUp', PAGE, 'Go up one level in the URL', ['gu']),
    C('goRoot', PAGE, 'Go to the root of the site', ['gU']),
    C('enterInsert', PAGE, 'Insert mode (pass keys to the page)', ['i']),
    C('enterVisual', PAGE, 'Visual mode', ['v']),
    C('enterVisualLine', PAGE, 'Visual line mode', ['V']),
    C('focusInput', PAGE, 'Focus the first text input', ['gi']),
    C('linkHints', PAGE, 'Open a link', ['f']),
    C('linkHintsNewTab', PAGE, 'Open a link in a background tab', ['F']),
    C('linkHintsNewTabFg', PAGE, 'Open a link in a new tab', ['<a-f>']),
    C('yankLinkHint', PAGE, 'Copy a link URL', ['yf']),
    C('prevPage', PAGE, 'Follow the "previous" link', ['[[']),
    C('nextPage', PAGE, 'Follow the "next" link', [']]']),
    C('viewSource', PAGE, 'View page source', ['gs']),
    C('setMark', PAGE, 'Set a mark (a-z local, A-Z global)', ['m']),
    C('gotoMark', PAGE, 'Jump to a mark (`` = previous spot)', ['`']),
    C('zoomIn', PAGE, 'Zoom in', ['zi']),
    C('zoomOut', PAGE, 'Zoom out', ['zo']),
    C('zoomReset', PAGE, 'Reset zoom', ['z0']),

    C('openOmnibar', OMNI, 'Open URL, bookmark or history entry', ['o']),
    C('openOmnibarNewTab', OMNI, '…in a new tab', ['O']),
    C('openBookmarks', OMNI, 'Open a bookmark', ['b']),
    C('openBookmarksNewTab', OMNI, '…in a new tab', ['B']),
    C('editUrl', OMNI, 'Edit the current URL', ['ge']),
    C('editUrlNewTab', OMNI, '…and open in a new tab', ['gE']),
    C('switchTab', OMNI, 'Search open tabs', ['T']),

    C('enterFind', FIND, 'Find on page', ['/']),
    C('findNext', FIND, 'Next match', ['n']),
    C('findPrev', FIND, 'Previous match', ['N']),

    C('goBack', HIST, 'Go back', ['H']),
    C('goForward', HIST, 'Go forward', ['L']),

    C('newTab', TABS, 'New tab', ['t']),
    C('prevTab', TABS, 'Tab to the left', ['J', 'gT']),
    C('nextTab', TABS, 'Tab to the right', ['K', 'gt']),
    C('previousTab', TABS, 'Last visited tab', ['^']),
    C('firstTab', TABS, 'First tab', ['g0']),
    C('lastTab', TABS, 'Last tab', ['g$']),
    C('duplicateTab', TABS, 'Duplicate tab', ['yt']),
    C('closeTab', TABS, 'Close tab', ['x']),
    C('restoreTab', TABS, 'Restore closed tab', ['X']),
    C('moveTabToNewWindow', TABS, 'Move tab to a new window', ['W']),
    C('togglePin', TABS, 'Pin / unpin tab', ['<a-p>']),
    C('toggleMute', TABS, 'Mute / unmute tab', ['<a-m>']),
    C('moveTabLeft', TABS, 'Move tab left', ['<<']),
    C('moveTabRight', TABS, 'Move tab right', ['>>']),
    C('closeOtherTabs', TABS, 'Close all other tabs'),

    C('showHelp', MISC, 'Show this help', ['?']),
    C('openOptions', MISC, 'Open options'),
  ];

  return { DEFAULT_SETTINGS, COMMANDS };
})();
