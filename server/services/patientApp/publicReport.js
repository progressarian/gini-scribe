import pool from "../../config/db.js";
import { sortByMachine } from "../lab/labMachineOrder.js";
import { labReportDesign } from "../lab/labReportSettings.js";
import { resolveShareLink } from "./reportLinks.js";

export async function publicReport(token, db = pool) {
  const link = await resolveShareLink(token, db);
  if (!link) return null;
  const [{ layout, images }, sections] = await Promise.all([
    labReportDesign(db),
    sortByMachine(link.sections, (section) => section.name, db),
  ]);
  const { header, results, footer } = layout;
  return {
    first_name: link.firstName,
    patient_name: link.patientName,
    title: link.document.title,
    doc_date: link.document.doc_date,
    values: link.values,
    amended: link.amended,
    expires_at: link.expiresAt,
    file_url: `/api/public/report/${token}/file`,
    report: {
      hospital: {
        name: header.name,
        tagline: header.tagline,
        address: header.address,
        phone: header.phone,
        logo: header.showLogo ? images.logo : null,
      },
      accent: results.accentColor,
      title: results.title,
      columns: {
        test: results.testLabel,
        result: results.resultLabel,
        unit: results.unitLabel,
        range: results.rangeLabel,
      },
      referrer: link.referrer,
      collected: link.collected,
      reported: link.reported,
      sections,
      end_text: footer.endText,
    },
  };
}
