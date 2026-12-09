export default function TubeSwatch({ hex }) {
  if (!hex) return null;
  return <span className="lbl-swatch" style={{ "--tube": hex }} aria-hidden="true" />;
}
