import { useIsMutating } from "@tanstack/react-query";
import "./SavingBar.css";

// A thin bar across the top of every page while anything is being saved. It
// waits a moment before showing (see the CSS), so quick saves don't flicker.
// Decorative: the button or switch that started the save says so in words.
export default function SavingBar() {
  return useIsMutating() > 0 ? <div className="savingbar" aria-hidden="true" /> : null;
}
