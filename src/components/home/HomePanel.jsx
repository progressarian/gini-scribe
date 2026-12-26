import LoadingRows from "../giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";

export default function HomePanel({
  icon,
  tone = "brand",
  title,
  count,
  action,
  loading,
  isEmpty,
  empty,
  footer,
  children,
}) {
  const body = () => {
    if (loading) return <LoadingRows label={`Loading ${title.toLowerCase()}`} rows={4} />;
    if (isEmpty) {
      return (
        <LabEmpty icon={icon} title={empty.title} action={empty.action}>
          {empty.hint}
        </LabEmpty>
      );
    }
    return (
      <>
        <ul className="hm-list">{children}</ul>
        {footer ? <p className="hm-foot">{footer}</p> : null}
      </>
    );
  };
  return (
    <LabSection
      className="hm-panel"
      icon={icon}
      tone={tone}
      title={title}
      count={count}
      action={action}
    >
      {body()}
    </LabSection>
  );
}
