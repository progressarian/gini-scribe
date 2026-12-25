import LoadingRows from "./LoadingRows";

export default function MedicinesLoading({ error, onRetry }) {
  if (!error) return <LoadingRows label="Loading the current medicines" rows={3} />;
  return (
    <div className="rx-seed" role="alert">
      <p className="cn-empty">{error}</p>
      <button type="button" className="btn-sm" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
