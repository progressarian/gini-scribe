import Ico from "./Ico";

export default function SectionTitle({ icon, id, as: Heading = "h2", children }) {
  return (
    <Heading id={id} className="sec-title">
      <span className="sec-title__icon">
        <Ico as={icon} size={15} />
      </span>
      {children}
    </Heading>
  );
}
