const DEFAULTS = {
  enabled: true,
  hintStyle: 'rim',
  edgeReleaseRolls: 2,
  edgeZoneOnly: false,
  invertDirection: false,
  smoothExtraDelta: 240,
};

const els = {
  enabled: document.getElementById('enabled'),
  hintStyle: document.getElementById('hintStyle'),
  edgeReleaseRolls: document.getElementById('edgeReleaseRolls'),
  edgeZoneOnly: document.getElementById('edgeZoneOnly'),
  invertDirection: document.getElementById('invertDirection'),
  smoothExtraDelta: document.getElementById('smoothExtraDelta'),
  smoothExtraDeltaVal: document.getElementById('smoothExtraDeltaVal'),
};

function render(cfg) {
  els.enabled.checked = Boolean(cfg.enabled);
  els.hintStyle.value = cfg.hintStyle;
  els.edgeReleaseRolls.value = String(cfg.edgeReleaseRolls);
  els.edgeZoneOnly.checked = Boolean(cfg.edgeZoneOnly);
  els.invertDirection.checked = Boolean(cfg.invertDirection);
  els.smoothExtraDelta.value = String(cfg.smoothExtraDelta);
  els.smoothExtraDeltaVal.textContent = `${cfg.smoothExtraDelta} px`;
}

function save(patch) {
  chrome.storage.sync.set(patch);
}

chrome.storage.sync.get(DEFAULTS, (items) => {
  render(items);
});

els.enabled.addEventListener('change', () => save({ enabled: els.enabled.checked }));
els.hintStyle.addEventListener('change', () => save({ hintStyle: els.hintStyle.value }));
els.edgeReleaseRolls.addEventListener('change', () =>
  save({ edgeReleaseRolls: Number(els.edgeReleaseRolls.value) })
);
els.edgeZoneOnly.addEventListener('change', () => save({ edgeZoneOnly: els.edgeZoneOnly.checked }));
els.invertDirection.addEventListener('change', () =>
  save({ invertDirection: els.invertDirection.checked })
);
els.smoothExtraDelta.addEventListener('input', () => {
  const val = Number(els.smoothExtraDelta.value);
  els.smoothExtraDeltaVal.textContent = `${val} px`;
  save({ smoothExtraDelta: val });
});
