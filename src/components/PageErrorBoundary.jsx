import { Component } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";
import "./PageErrorBoundary.css";
import { isChunkLoadError } from "../lib/chunkErrors";

export default class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`Page error in ${this.props.name || "unknown"}:`, error, errorInfo);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const outdated = isChunkLoadError(this.state.error);
    return (
      <div className="page-error">
        <section className="page-error__card" role="alert">
          <span className="page-error__icon" aria-hidden="true">
            {outdated ? <RotateCw size={22} /> : <TriangleAlert size={22} />}
          </span>
          <h2 className="page-error__title">
            {outdated ? "This page needs a reload" : "Unable to show this page"}
          </h2>
          <p className="page-error__msg">
            {outdated
              ? "The app may have been updated since you opened it. Reload to continue."
              : "This page has a fault and could not be drawn. It is not because of anything you entered. Try again, or reload the page. The rest of the app still works."}
          </p>
          <div className="page-error__actions">
            {!outdated && (
              <button
                type="button"
                className="page-error__btn page-error__btn--primary"
                onClick={() => this.setState({ hasError: false, error: null })}
              >
                Try again
              </button>
            )}
            <button
              type="button"
              className={`page-error__btn${outdated ? " page-error__btn--primary" : ""}`}
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </div>
        </section>
      </div>
    );
  }
}
