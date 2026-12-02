let _config = null;
let _configured = false;
let _modalPromise = null;

function loadEventShopModal() {
  return (_modalPromise ||= import("./event-shop-modal.js").catch((err) => {
    _modalPromise = null;
    throw err;
  }));
}

export function configureEventShopModal(config) {
  _config = config;
  _configured = false;
}

export async function openEventShopModal(currencyId) {
  const { EventShopModal } = await loadEventShopModal();
  if (_config && !_configured) {
    EventShopModal.configure(_config);
    _configured = true;
  }
  return EventShopModal.open(currencyId);
}
