// The toolbar button opens the side panel, where all of the UI lives (PRD «Интерфейс»).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e: unknown) => console.error(e));
