/** USB / Bluetooth keyboard-wedge barcode scan burst detector. */
export function bindBarcodeScanner(onBarcode) {
  let buffer = "";
  let lastKeyTime = 0;

  const handler = (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const now = performance.now();
    if (now - lastKeyTime > 80) buffer = "";
    lastKeyTime = now;

    if (e.key === "Enter" && buffer.length >= 4) {
      e.preventDefault();
      const code = buffer;
      buffer = "";
      onBarcode(code);
    } else if (e.key.length === 1) {
      buffer += e.key;
    }
  };

  document.addEventListener("keydown", handler);
  return () => document.removeEventListener("keydown", handler);
}
