import { staffRoleLabel } from "../../../shared/staffRoles.js";
import { doctorLabel } from "../../../shared/labOnly.js";

const ROLE_GROUPS = [
  { roles: ["admin"], label: "Admin", showSpecialty: true },
  { roles: ["consultant"], label: "Consultants", showSpecialty: true },
  { roles: ["mo"], label: "Medical Officers" },
  { roles: ["rx_mo"], label: "MO — Prescriptions" },
  { roles: ["nurse"], label: "Nursing" },
  { roles: ["coordinator"], label: "Coordinators" },
  { roles: ["care_coordinator"], label: "Care Coordinators" },
  { roles: ["lab"], label: "Laboratory" },
  { roles: ["lab_admin"], label: "Lab Admin" },
  { roles: ["machine_tech"], label: "Machine Test Station" },
  { roles: ["echo_tech"], label: "Echo Station" },
  { roles: ["xray_tech"], label: "X-Ray Station" },
  { roles: ["tech"], label: "Technicians" },
  { roles: ["pharmacy"], label: "Pharmacy" },
  { roles: ["pharmacy_admin"], label: "Pharmacy Admin" },
  { roles: ["rx"], label: "Prescription Explainer" },
  { roles: ["reception"], label: "Reception" },
  { roles: ["reception_admin"], label: "Reception Admin" },
  { roles: ["obt"], label: "OBT Team" },
  { roles: ["auditor"], label: "Auditors" },
  { roles: ["queue_display"], label: "Queue Screen" },
  { roles: ["head_of_growth", "growth_manager", "growth_executive"], label: "Growth" },
];

const GROUPED_ROLES = new Set(ROLE_GROUPS.flatMap((group) => group.roles));

const normalize = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

const toPerson = (staff, { label, showSpecialty }) => ({
  id: String(staff.id),
  name: doctorLabel(staff.name),
  detail: showSpecialty ? staff.specialty : "",
  searchText: ` ${normalize(
    [
      doctorLabel(staff.name),
      staff.name,
      staff.short_name,
      staff.specialty,
      label,
      staffRoleLabel(staff.role),
    ]
      .filter(Boolean)
      .join(" "),
  )}`,
});

export function groupStaff(staffList) {
  const otherGroup = { label: "Other", showSpecialty: true };
  return [...ROLE_GROUPS, otherGroup]
    .map((group) => ({
      label: group.label,
      people: staffList
        .filter((staff) =>
          group.roles ? group.roles.includes(staff.role) : !GROUPED_ROLES.has(staff.role),
        )
        .map((staff) => toPerson(staff, group)),
    }))
    .filter((group) => group.people.length);
}

export function searchGroups(groups, query) {
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  return groups
    .map((group) => ({
      ...group,
      people: group.people.filter((person) =>
        words.every((word) => person.searchText.includes(` ${word}`)),
      ),
    }))
    .filter((group) => group.people.length);
}
