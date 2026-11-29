/**
 * Care type categories for the appointment booking flow.
 */
export interface CareType {
  id: string;
  label: string;
  icon: string;        // Ionicons name
  color: string;
  description: string;
  available: boolean;
}

export const CARE_TYPES: CareType[] = [
  { id: 'hospital', label: 'Hospital', icon: 'business-outline', color: '#1A237E', description: 'Visit a hospital', available: true },
  { id: 'clinic', label: 'Clinic', icon: 'medkit-outline', color: '#047857', description: 'Visit a clinic', available: true },
  { id: 'lab', label: 'Diagnostic Lab', icon: 'flask-outline', color: '#F59E0B', description: 'Book lab tests', available: true },
  { id: 'home', label: 'Home Visit', icon: 'home-outline', color: '#8B5CF6', description: 'Coming soon', available: false },
];
