import { pool } from '../config/db.js';

// Reusing your metadata-only strategy to keep performance high
const REPORT_METADATA_COLUMNS = `
  "id", "userId", "uploadedBy", "doctorId", "title", "category",
  "fileSize", "mimeType", "visibility", "originalFileName",
  "created_at", "updated_at"
`;

/**
 * @route   GET /api/doctor/reports
 * @desc    Get all patient reports shared with the logged-in doctor
 */
export async function getUserReport(req, res) {
  try {
    // Assuming req.user is populated by your auth middleware
    const doctorId = req.user.id; 

    // Query filters:
    // 1. The report must be explicitly assigned to this doctorId
    // 2. The patient must have set the visibility to 'doctor'
    const query = `
      SELECT 
        ${REPORT_METADATA_COLUMNS}
      FROM "Report"
      WHERE "doctorId" = $1 
        AND "visibility" = 'doctor'
      ORDER BY "created_at" DESC;
    `;

    const result = await pool.query(query, [doctorId]);

    return res.status(200).json({
      success: true,
      count: result.rowCount,
      data: result.rows
    });

  } catch (err) {
    console.error("Error in getUserReport:", err);
    return res.status(500).json({ 
      success: false, 
      message: "Internal server Error fetching doctor accessible reports." 
    });
  }
}

/** Return a report file only when it is shared with the authenticated doctor. */
export async function getDoctorSharedReportById(req, res) {
  try {
    const doctorId = req.user.id;
    const { id } = req.params;
    const result = await pool.query(
      `SELECT ${REPORT_METADATA_COLUMNS}, "fileData"
       FROM "Report"
       WHERE "id" = $1
         AND "visibility" = 'doctor'
         AND (
           "doctorId" = $2 OR (
             "doctorId" IS NULL AND EXISTS (
               SELECT 1 FROM "Appointment" a
               WHERE a."userId" = "Report"."userId" AND a."doctorId" = $2
             )
           )
         )
       LIMIT 1`,
      [id, doctorId]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Shared report not found.' });
    }
    return res.status(200).json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('Error fetching doctor shared report:', err);
    return res.status(500).json({ success: false, message: 'Unable to load shared report.' });
  }
}
