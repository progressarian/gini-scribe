export const REQUEST_DUE_DAYS = 30;

export const REQUEST_KINDS = [
  { value: "access", label: "Copy of records" },
  { value: "correction", label: "Correction" },
  { value: "deletion", label: "Deletion" },
  { value: "withdraw_consent", label: "Withdraw consent" },
  { value: "nominee", label: "Nominate a person" },
  { value: "complaint", label: "Complaint" },
];

export const REQUEST_STATUSES = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "rejected", label: "Rejected" },
];

export const CLOSED_STATUSES = ["completed", "rejected"];

export const NEXT_STATUSES = {
  open: ["in_progress", "completed", "rejected"],
  in_progress: ["completed", "rejected"],
  completed: [],
  rejected: [],
};

export const labelIn = (list, value) => list.find((o) => o.value === value)?.label || value;
