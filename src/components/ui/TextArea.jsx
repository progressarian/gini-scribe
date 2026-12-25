import { forwardRef } from "react";
import "./TextArea.css";

const TextArea = forwardRef(function TextArea({ className = "", ...props }, ref) {
  return <textarea ref={ref} className={`text-area ${className}`.trim()} {...props} />;
});

export default TextArea;
