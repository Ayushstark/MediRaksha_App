/**
 * Health concern categories for the hybrid appointment booking flow.
 * Each concern maps to one or more specialities used to filter doctors.
 */
export interface HealthConcern {
  id: string;
  label: string;
  icon: string;        // FontAwesome5 icon name
  color: string;
  specialities: string[]; // Maps to normalizeSpeciality output
}

export const HEALTH_CONCERNS: HealthConcern[] = [
  {
    id: 'general',
    label: 'Fever &\nGeneral',
    icon: 'thermometer-half',
    color: '#EF4444',
    specialities: ['General Physician', 'General Medicine'],
  },
  {
    id: 'heart',
    label: 'Heart &\nChest',
    icon: 'heartbeat',
    color: '#DC2626',
    specialities: ['Cardiologist', 'Cardiology'],
  },
  {
    id: 'bone',
    label: 'Bone &\nJoint',
    icon: 'bone',
    color: '#F97316',
    specialities: ['Orthopedic Surgeon', 'Orthopedics'],
  },
  {
    id: 'skin',
    label: 'Skin &\nHair',
    icon: 'hand-holding-medical',
    color: '#8B5CF6',
    specialities: ['Dermatologist', 'Dermatology'],
  },
  {
    id: 'brain',
    label: 'Brain &\nNerves',
    icon: 'brain',
    color: '#EC4899',
    specialities: ['Neurologist', 'Neurology'],
  },
  {
    id: 'child',
    label: 'Child\nHealth',
    icon: 'baby',
    color: '#06B6D4',
    specialities: ['Pediatrician', 'Pediatrics'],
  },
  {
    id: 'dental',
    label: 'Dental\nCare',
    icon: 'tooth',
    color: '#14B8A6',
    specialities: ['Dentist', 'Dental'],
  },
  {
    id: 'eye',
    label: 'Eye\nCare',
    icon: 'eye',
    color: '#3B82F6',
    specialities: ['Ophthalmologist', 'Ophthalmology'],
  },
  {
    id: 'women',
    label: "Women's\nHealth",
    icon: 'female',
    color: '#D946EF',
    specialities: ['Gynecologist', 'Gynecology', 'Obstetrics'],
  },
  {
    id: 'mental',
    label: 'Mental\nHealth',
    icon: 'smile',
    color: '#10B981',
    specialities: ['Psychiatrist', 'Psychiatry', 'Psychology'],
  },
  {
    id: 'ent',
    label: 'Ear Nose\nThroat',
    icon: 'stethoscope',
    color: '#6366F1',
    specialities: ['ENT', 'ENT Specialist', 'Otolaryngology'],
  },
  {
    id: 'lab',
    label: 'Lab\nTests',
    icon: 'vials',
    color: '#F59E0B',
    specialities: [], // Routes to NearbyHospitals with lab filter
  },
];
