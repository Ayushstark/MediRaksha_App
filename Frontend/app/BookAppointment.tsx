import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    ScrollView,
    Alert,
    TextInput,
    Platform,
    Modal,
    ActivityIndicator,
    KeyboardAvoidingView,
    Linking,
} from 'react-native';
import { Ionicons, FontAwesome5 } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import DateTimePicker from '@react-native-community/datetimepicker';
import Animated, { FadeInUp, ZoomIn, SlideInRight } from 'react-native-reanimated';
import { classifySymptom } from '../services/huggingFaceService';
import API from '../apiClient';
import {
    bookAppointment,
    getAvailableSlots,
    getCurrentProfile,
    getDoctors,
    getPatientAppointments,
    normalizeSpeciality,
    toDateString,
    isSlotPassed,
    parseTo24Hour,
    formatTime12Hour,
    formatSlotDateBadge,
    formatSlotDateFull,
} from '../services/medirakshaApi';
import { scheduleAppointmentReminder } from '../services/appointmentReminders';
import { colors } from '../constants/theme';
import { HEALTH_CONCERNS } from '../constants/healthConcerns';
import { CARE_TYPES, CareType } from '../constants/careTypes';

const STEP_LABELS = ['Discover', 'Doctor', 'Schedule', 'Confirm'];

const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371;
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
};

export default function BookAppointment() {
    const router = useRouter();
    const params = useLocalSearchParams();
    const { doctorId, doctorName } = params;
    const hasDirectDoctor = Boolean(doctorId || doctorName);

    const passedAvailability = useMemo(() => {
        try {
            const raw = Array.isArray(params.availability) ? params.availability[0] : params.availability;
            const parsed = raw ? JSON.parse(String(raw)) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }, [params.availability]);

    // ─── Step state ───────────────────────────────────────────────
    const [step, setStep] = useState(hasDirectDoctor ? 3 : 1);

    // ─── Data state ──────────────────────────────────────────────
    const [allDoctors, setAllDoctors] = useState<any[]>([]);
    const [rawDoctorMap, setRawDoctorMap] = useState<Record<string, string[]>>({});
    const [slots, setSlots] = useState<any[]>([]);
    const [loadingDoctors, setLoadingDoctors] = useState(true);
    const [loadingSlots, setLoadingSlots] = useState(false);
    const [userCoords, setUserCoords] = useState<{ latitude: number; longitude: number } | null>(null);
    const [patientProfile, setPatientProfile] = useState<any>(null);

    // ─── Discovery & Filter state (Steps 1–2) ─────────────────────
    const [selectedConcern, setSelectedConcern] = useState<string | null>(null);
    const [selectedHospital, setSelectedHospital] = useState<string>('All');
    const [selectedSpecialtyFilter, setSelectedSpecialtyFilter] = useState<string>('All');
    const [selectedCareType, setSelectedCareType] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [aiMatching, setAiMatching] = useState(false);
    const [sortBy, setSortBy] = useState<'distance' | 'rating' | 'slots'>('distance');

    // ─── Booking state (Steps 3–4) ──────────────────────────────
    const [selectedDoctor, setSelectedDoctor] = useState<any>(null);
    const [consultType, setConsultType] = useState('In-Person');
    const [selectedDate, setSelectedDate] = useState(() => {
        if (params.initialDate) {
            const d = new Date(`${params.initialDate}T00:00:00`);
            if (!isNaN(d.getTime())) return d;
        }
        return new Date();
    });
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [selectedTimeSlot, setSelectedTimeSlot] = useState<any>(null);
    const [reason, setReason] = useState('');
    const [bookingFor, setBookingFor] = useState<'self' | 'family'>('self');
    const [familyMemberName, setFamilyMemberName] = useState('');
    const [familyRelation, setFamilyRelation] = useState('');
    const [selectedReport, setSelectedReport] = useState<DocumentPicker.DocumentPickerAsset | null>(null);

    // ─── Logic states ────────────────────────────────────────────
    const [loading, setLoading] = useState(false);
    const [showSuccess, setShowSuccess] = useState(false);
    const [confirmedAppointmentId, setConfirmedAppointmentId] = useState<string>('');

    // ═══════════════════════════════════════════════════════════════
    //  EFFECTS
    // ═══════════════════════════════════════════════════════════════

    // 1) Refresh patient profile on screen focus (handles returning from EditProfile)
    useFocusEffect(
        useCallback(() => {
            getCurrentProfile('Patient')
                .then(profile => setPatientProfile(profile))
                .catch(() => {});
        }, [])
    );

    // 2) Fetch all doctors + optional GPS distance in background
    useEffect(() => {
        let mounted = true;
        (async () => {
            try {
                setLoadingDoctors(true);
                const perm = await Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' }));
                let coords: { latitude: number; longitude: number } | null = null;
                if (perm.status === 'granted') {
                    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
                    if (pos?.coords) {
                        coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
                        if (mounted) setUserCoords(coords);
                    }
                }

                const data = await getDoctors(coords || undefined);
                if (!mounted) return;
                const rawMap: Record<string, string[]> = {};
                const doctors = (Array.isArray(data) ? data : []).map((doc: any) => {
                    rawMap[doc.id] = Array.isArray(doc.availability) ? doc.availability : [];
                    let distance = doc.distance;
                    if (coords && distance == null && doc.latitude != null && doc.longitude != null) {
                        distance = Number(haversineKm(coords.latitude, coords.longitude, Number(doc.latitude), Number(doc.longitude)).toFixed(1));
                    }
                    return {
                        id: doc.id,
                        name: doc.name,
                        specialty: normalizeSpeciality(doc.speciality ?? doc.specialization ?? doc.specialty),
                        hospitalName: doc.hospital || 'MediRaksha Clinic',
                        address: doc.address || '',
                        phone: doc.number || doc.phone || '',
                        distance: distance !== undefined && distance !== null ? Number(distance) : undefined,
                        rating: doc.rating || 4.8,
                        exp: doc.experience ? `${doc.experience} yrs` : '10+ yrs',
                        fee: doc.fee || '500',
                        latitude: doc.latitude,
                        longitude: doc.longitude,
                        availableSlots: Array.isArray(doc.availableSlots) ? doc.availableSlots : [],
                    };
                });
                setRawDoctorMap(rawMap);
                setAllDoctors(doctors);
            } catch (err) {
                console.warn('Failed to load doctors:', err);
            } finally {
                if (mounted) setLoadingDoctors(false);
            }
        })();
        return () => { mounted = false; };
    }, []);

    // 3) Handle direct-doctor entry (from DoctorDetails / HospitalDetails / UpcomingAppointments)
    useEffect(() => {
        if (params.initialDate) {
            try {
                const d = new Date(`${params.initialDate}T00:00:00`);
                if (!isNaN(d.getTime())) setSelectedDate(d);
            } catch { /* ignore */ }
        }
        if (!doctorId && !doctorName) return;
        // Strip "Dr." prefix for flexible matching (DB may store name with or without it)
        const stripHonorific = (s: string) => s.replace(/^(dr|mr|ms|mrs|prof)\.?\s+/i, '').toLowerCase().trim();
        const found = allDoctors.find(d =>
            (doctorId && String(d.id) === String(doctorId)) ||
            (doctorName && stripHonorific(String(d.name)) === stripHonorific(String(doctorName)))
        );
        if (found) {
            setSelectedDoctor({
                ...found,
                availableSlots: found.availableSlots?.length ? found.availableSlots : passedAvailability,
            });
        } else {
            setSelectedDoctor({
                id: String(doctorId || ''),
                name: String(doctorName || 'Selected Doctor'),
                specialty: String(params.specialty || 'General Physician'),
                hospitalName: String(params.hospitalName || 'MediRaksha Clinic'),
                availableSlots: passedAvailability,
            });
            if (passedAvailability.length) setSlots(passedAvailability);
        }
    }, [doctorId, doctorName, allDoctors, passedAvailability, params.initialDate, params.specialty, params.hospitalName]);

    // 4) Derived hospitals & specialities for hybrid Hospital → Speciality → Doctor filtering
    const hospitalOptions = useMemo(() => {
        const set = new Set<string>();
        allDoctors.forEach(d => {
            if (d.hospitalName) set.add(d.hospitalName);
        });
        return ['All', ...Array.from(set).sort()];
    }, [allDoctors]);

    const specialityOptions = useMemo(() => {
        const set = new Set<string>();
        const pool = selectedHospital === 'All'
            ? allDoctors
            : allDoctors.filter(d => d.hospitalName === selectedHospital);
        pool.forEach(d => {
            if (d.specialty) set.add(d.specialty);
        });
        return ['All', ...Array.from(set).sort()];
    }, [allDoctors, selectedHospital]);

    // Reset speciality filter if chosen hospital doesn't offer it
    useEffect(() => {
        if (selectedSpecialtyFilter !== 'All' && !specialityOptions.includes(selectedSpecialtyFilter)) {
            setSelectedSpecialtyFilter('All');
        }
    }, [specialityOptions, selectedSpecialtyFilter]);

    // 5) Filtered + sorted doctor list
    const filteredDoctorList = useMemo(() => {
        let list = [...allDoctors];

        if (selectedCareType === 'clinic') {
            const clinicMatches = list.filter(doc =>
                String(doc.hospitalName || '').toLowerCase().includes('clinic')
            );
            if (clinicMatches.length > 0) list = clinicMatches;
        }

        if (selectedHospital !== 'All') {
            list = list.filter(doc => doc.hospitalName === selectedHospital);
        }

        if (selectedSpecialtyFilter !== 'All') {
            list = list.filter(doc => doc.specialty === selectedSpecialtyFilter);
        } else if (selectedConcern) {
            const concern = HEALTH_CONCERNS.find(c => c.id === selectedConcern);
            if (concern && concern.specialities.length > 0) {
                list = list.filter(doc =>
                    concern.specialities.some(spec => {
                        const docSpec = normalizeSpeciality(doc.specialty).toLowerCase();
                        const targetSpec = spec.toLowerCase();
                        return docSpec.includes(targetSpec) || targetSpec.includes(docSpec);
                    })
                );
            }
        }

        if (searchQuery.trim()) {
            // Normalize punctuation (e.g. "Dr.Kanhaiya" -> "dr kanhaiya") and strip honorifics
            // so searching "Dr. Kanhaiya Lal" or "Dr.Kanhaiya" finds "Kanhaiya Lal" and vice versa.
            const normalizedQuery = searchQuery.trim().toLowerCase().replace(/\./g, ' ');
            const rawTokens = normalizedQuery.split(/\s+/).filter(Boolean);
            const honorifics = new Set(['dr', 'mr', 'ms', 'mrs', 'prof']);
            const tokens = rawTokens.filter(t => !honorifics.has(t));
            if (tokens.length > 0) {
                list = list.filter(doc => {
                    const name = String(doc.name || '').toLowerCase().replace(/\./g, ' ');
                    const hay = `${name} dr ${name} ${String(doc.specialty || '').toLowerCase()} ${String(doc.hospitalName || '').toLowerCase()} ${String(doc.address || '').toLowerCase()}`;
                    return tokens.every(t => hay.includes(t));
                });
            }
        }

        list.sort((a, b) => {
            if (sortBy === 'distance') return (a.distance ?? 99999) - (b.distance ?? 99999);
            if (sortBy === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
            const sa = (a.availableSlots || []).filter((s: any) => s.status !== 'booked').length;
            const sb = (b.availableSlots || []).filter((s: any) => s.status !== 'booked').length;
            return sb - sa;
        });

        return list;
    }, [allDoctors, selectedCareType, selectedHospital, selectedSpecialtyFilter, selectedConcern, searchQuery, sortBy]);

    // Quick search preview on Step 1
    const quickSearchMatches = useMemo(() => {
        if (!searchQuery.trim()) return [];
        const normalizedQuery = searchQuery.trim().toLowerCase().replace(/\./g, ' ');
        const rawTokens = normalizedQuery.split(/\s+/).filter(Boolean);
        const honorifics = new Set(['dr', 'mr', 'ms', 'mrs', 'prof']);
        const tokens = rawTokens.filter(t => !honorifics.has(t));
        if (tokens.length === 0) return allDoctors;
        return allDoctors.filter(doc => {
            const name = String(doc.name || '').toLowerCase().replace(/\./g, ' ');
            const hay = `${name} dr ${name} ${String(doc.specialty || '').toLowerCase()} ${String(doc.hospitalName || '').toLowerCase()} ${String(doc.address || '').toLowerCase()}`;
            return tokens.every(t => hay.includes(t));
        });
    }, [allDoctors, searchQuery]);

    // 6) Available date pills for selected doctor
    const doctorAvailableDates = useMemo(() => {
        const pool = (selectedDoctor?.availableSlots?.length ? selectedDoctor.availableSlots : passedAvailability) || [];
        const dateSet = new Set<string>();
        const todayStr = toDateString(new Date());
        pool.forEach((slot: any) => {
            const d = slot.bookingDate || slot.date;
            if (d && d >= todayStr && slot.status !== 'booked' && !isSlotPassed(d, slot.slotTime || slot.time)) {
                dateSet.add(d);
            }
        });
        return Array.from(dateSet).sort();
    }, [selectedDoctor, passedAvailability]);

    // 7) Auto-advance date to first available
    useEffect(() => {
        if (doctorAvailableDates.length > 0 && !params.initialDate) {
            const todayStr = toDateString(new Date());
            if (!doctorAvailableDates.includes(todayStr)) {
                setSelectedDate(new Date(`${doctorAvailableDates[0]}T00:00:00`));
            }
        }
    }, [doctorAvailableDates, params.initialDate]);

    // 8) Load slots when doctor / date / step changes
    useEffect(() => {
        if (selectedDoctor && selectedDate && step === 3) loadSlots();
    }, [selectedDoctor?.id, toDateString(selectedDate), step]);

    // 9) Auto-select initial slot
    useEffect(() => {
        if (slots.length > 0 && !selectedTimeSlot) {
            const targetId = params.initialSlotId as string | undefined;
            const targetTime = params.initialSlotTime as string | undefined;
            if (targetId) {
                const match = slots.find((s: any) => String(s.id || s._id) === String(targetId));
                if (match) setSelectedTimeSlot(match);
            } else if (targetTime) {
                const match = slots.find((s: any) => (s.slotTime || s.time) === targetTime);
                if (match) setSelectedTimeSlot(match);
            }
        }
    }, [slots, params.initialSlotId, params.initialSlotTime, selectedTimeSlot]);

    // 10) Grouped slots by time of day
    const groupedSlots = useMemo(() => {
        const dateKey = toDateString(selectedDate);
        const visible = slots.filter((s: any) => !isSlotPassed(s.bookingDate || s.date || dateKey, s.slotTime || s.time));
        const groups: { label: string; icon: string; slots: any[] }[] = [
            { label: 'Morning', icon: 'sunny-outline', slots: [] },
            { label: 'Afternoon', icon: 'partly-sunny-outline', slots: [] },
            { label: 'Evening', icon: 'moon-outline', slots: [] },
        ];
        visible.forEach((slot: any) => {
            const parsed = parseInt(parseTo24Hour(slot.slotTime || slot.time).split(':')[0], 10);
            const h = Number.isFinite(parsed) ? parsed : 9;
            if (h < 12) groups[0].slots.push(slot);
            else if (h < 17) groups[1].slots.push(slot);
            else groups[2].slots.push(slot);
        });
        return groups.filter(g => g.slots.length > 0);
    }, [slots, selectedDate]);

    // 11) Profile completeness metrics
    const profileFields = useMemo(() => {
        const items = [
            patientProfile?.name,
            patientProfile?.email,
            patientProfile?.phoneNumber || patientProfile?.number,
            patientProfile?.age,
            patientProfile?.gender,
        ];
        const filled = items.filter(Boolean).length;
        const pct = Math.round((filled / items.length) * 100);
        const missingCore = !patientProfile?.name || !(patientProfile?.phoneNumber || patientProfile?.number);
        return { pct, missingCore };
    }, [patientProfile]);

    // ═══════════════════════════════════════════════════════════════
    //  HANDLERS
    // ═══════════════════════════════════════════════════════════════

    const enableGpsDistance = async () => {
        try {
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') {
                Alert.alert('Location Permission', 'Enable location access to sort doctors by distance.');
                return;
            }
            const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            setUserCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
            setAllDoctors(prev =>
                prev.map(doc => {
                    if (doc.latitude != null && doc.longitude != null) {
                        return {
                            ...doc,
                            distance: Number(haversineKm(pos.coords.latitude, pos.coords.longitude, Number(doc.latitude), Number(doc.longitude)).toFixed(1)),
                        };
                    }
                    return doc;
                })
            );
        } catch {
            Alert.alert('GPS Unavailable', 'Could not detect your current location.');
        }
    };

    const goNext = () => setStep(s => Math.min(s + 1, 4));
    const goBack = () => {
        if (step <= 1) { router.back(); return; }
        if (step === 3) { setSelectedTimeSlot(null); }
        setStep(s => s - 1);
    };

    const handleConcernSelect = (concern: typeof HEALTH_CONCERNS[0]) => {
        if (concern.id === 'lab') {
            router.push({ pathname: '/MediConnect', params: { initialCategory: 'labs' } });
            return;
        }
        setSelectedConcern(concern.id);
        setSelectedSpecialtyFilter('All');
        setSelectedHospital('All');
        setSelectedCareType('all');
        setStep(2);
    };

    const handleCareTypeSelect = (care: CareType) => {
        if (!care.available) {
            Alert.alert('Home Visit — Coming Soon', 'At-home doctor consultations and sample collections will be available in the next update.');
            return;
        }
        if (care.id === 'lab') {
            router.push({ pathname: '/MediConnect', params: { initialCategory: 'labs' } });
            return;
        }
        if (care.id === 'hospital') {
            setSelectedCareType('hospital');
            setSelectedConcern(null);
            // Pre-select first real hospital if available so hospital -> speciality -> doctor is immediate
            if (hospitalOptions.length > 1) {
                setSelectedHospital(hospitalOptions[1]);
            }
            setStep(2);
            return;
        }
        if (care.id === 'clinic') {
            setSelectedCareType('clinic');
            setSelectedConcern(null);
            setSelectedHospital('All');
            setStep(2);
        }
    };

    const handleDoctorSelect = (doctor: any) => {
        setSelectedDoctor(doctor);
        setSelectedTimeSlot(null);
        setSlots([]);
        setStep(3);
    };

    const resetAllFilters = () => {
        setSearchQuery('');
        setSelectedConcern(null);
        setSelectedHospital('All');
        setSelectedSpecialtyFilter('All');
        setSelectedCareType('all');
    };

    const handleAiMatch = async () => {
        if (!reason.trim()) {
            Alert.alert('Describe Your Symptoms', 'Please enter what you are feeling so AI can match a speciality.');
            return;
        }
        setAiMatching(true);
        try {
            const specialtyNames = HEALTH_CONCERNS.flatMap(c => c.specialities).filter(Boolean);
            const result = await classifySymptom(reason, specialtyNames);
            if (result.label) {
                const matched = HEALTH_CONCERNS.find(c =>
                    c.specialities.some(s => s.toLowerCase().includes(result.label.toLowerCase()))
                );
                if (matched) {
                    setSelectedConcern(matched.id);
                    setSelectedHospital('All');
                    setSelectedSpecialtyFilter('All');
                    Alert.alert('AI Suggested', `Best match: ${matched.label.replace('\n', ' ')} (${result.label})`);
                    setStep(2);
                } else {
                    Alert.alert('AI Match', `Suggested speciality: ${result.label}. Showing all doctors.`);
                    setStep(2);
                }
            }
        } catch {
            Alert.alert('AI Error', 'Could not classify your symptoms. Please pick a concern manually.');
        } finally {
            setAiMatching(false);
        }
    };

    const loadSlots = async () => {
        if (!selectedDoctor) return;
        setLoadingSlots(true);
        setSelectedTimeSlot(null);
        setSlots([]);
        const dateStr = toDateString(selectedDate);
        try {
            const data: any = await getAvailableSlots(selectedDoctor.id, dateStr);
            if (typeof data === 'string' && data.trim().startsWith('<')) {
                clientSideFilter(dateStr);
                return;
            }
            if (Array.isArray(data) && data.length > 0) {
                setSlots(data);
            } else {
                clientSideFilter(dateStr);
            }
        } catch {
            clientSideFilter(dateStr);
        } finally {
            setLoadingSlots(false);
        }
    };

    const clientSideFilter = (dateStr: string) => {
        const publishedSlots = selectedDoctor?.availableSlots?.length
            ? selectedDoctor.availableSlots
            : passedAvailability;
        if (publishedSlots.length) {
            const filtered = publishedSlots
                .filter((s: any) => String(s.bookingDate || s.date || '').slice(0, 10) === dateStr)
                .map((s: any) => ({
                    ...s,
                    _id: String(s.id || s._id), id: String(s.id || s._id),
                    time: s.time || s.slotTime, slotTime: s.slotTime || s.time,
                    bookingDate: String(s.bookingDate || s.date || '').slice(0, 10),
                    date: String(s.date || s.bookingDate || '').slice(0, 10),
                }));
            setSlots(filtered);
            return;
        }
        const availability = rawDoctorMap[selectedDoctor?.id] || [];
        const prefix = `${dateStr} | `;
        const filtered = availability
            .filter((e: string) => e.startsWith(prefix))
            .map((e: string, i: number) => ({
                _id: `local-${dateStr}-${i}`,
                time: e.replace(prefix, '').trim(),
                status: 'available',
                isLocalSlot: true,
            }));
        setSlots(filtered);
    };

    const pickReport = async () => {
        try {
            const result = await DocumentPicker.getDocumentAsync({
                type: ['application/pdf', 'image/*'],
                copyToCacheDirectory: true,
            });
            if (!result.canceled && result.assets?.[0]) setSelectedReport(result.assets[0]);
        } catch {
            Alert.alert('Upload Error', 'Could not select the report file.');
        }
    };

    const uploadReport = async () => {
        if (!selectedReport || !selectedDoctor?.id) return;
        const formData = new FormData();
        formData.append('file', {
            uri: Platform.OS === 'ios' ? selectedReport.uri.replace('file://', '') : selectedReport.uri,
            name: selectedReport.name || `report_${Date.now()}.pdf`,
            type: selectedReport.mimeType || 'application/pdf',
        } as any);
        formData.append('title', selectedReport.name?.replace(/\.[^/.]+$/, '') || 'Medical Report');
        formData.append('category', 'other');
        formData.append('visibility', 'doctor');
        formData.append('doctorId', String(selectedDoctor.id));
        formData.append('uploadedBy', 'user');
        await API.post('/user/report/upload', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
        });
    };

    const handleRequestAppointmentFallback = () => {
        const buttons: any[] = [
            { text: 'Open Care Chat', onPress: () => router.push('/DoctorChat') },
            { text: 'Browse Other Doctors', onPress: () => setStep(2) },
        ];
        if (selectedDoctor?.phone) {
            buttons.unshift({
                text: `Call ${selectedDoctor.phone}`,
                onPress: () => Linking.openURL(`tel:${selectedDoctor.phone}`).catch(() => {}),
            });
        }
        buttons.push({ text: 'Close', style: 'cancel' });

        Alert.alert(
            'Request Appointment',
            `Dr. ${selectedDoctor?.name} has no published slots right now. You can message the care team to request a slot or choose another available doctor.`,
            buttons
        );
    };

    const handleBooking = async () => {
        if (profileFields.missingCore) {
            Alert.alert(
                'Complete Your Profile',
                'Please add your name and phone number in your profile before booking an appointment.',
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Edit Profile', onPress: () => router.push('/EditProfile') },
                ]
            );
            return;
        }
        if (!selectedTimeSlot) { Alert.alert('Required', 'Please pick a time slot.'); return; }
        if (!reason.trim()) { Alert.alert('Required', 'Please enter the reason for your visit.'); return; }
        if (bookingFor === 'family' && !familyMemberName.trim()) {
            Alert.alert('Family Member Name', 'Please enter the name of the family member you are booking for.');
            return;
        }

        const dateStr = selectedTimeSlot.bookingDate || selectedTimeSlot.date || toDateString(selectedDate);
        const slotTime = selectedTimeSlot.slotTime || selectedTimeSlot.time;

        if (isSlotPassed(dateStr, slotTime)) {
            setSlots(prev => prev.filter((s: any) => (s.id || s._id) !== (selectedTimeSlot.id || selectedTimeSlot._id)));
            setSelectedTimeSlot(null);
            Alert.alert('Time Slot Passed', 'This slot has already passed. Please select another.');
            return;
        }

        setLoading(true);
        try {
            if (selectedTimeSlot.isLocalSlot) throw new Error('Please select a server-published slot.');

            const slotId = String(selectedTimeSlot.id || selectedTimeSlot._id || '');

            // Re-validate slot availability (race condition guard)
            const latest = await getAvailableSlots(String(selectedDoctor?.id), dateStr).catch(() => slots);
            const stillOk = latest.find((s: any) => String(s.id || s._id) === slotId && s.status !== 'booked');
            if (!stillOk) {
                setSlots(latest); setSelectedTimeSlot(null);
                Alert.alert('Slot Taken', 'This slot was just booked. Please pick another.');
                return;
            }

            // Duplicate booking check (matches by doctorId OR doctorName on the same date)
            const existing = await getPatientAppointments().catch(() => []);
            const dup = existing.find((a: any) => {
                const sameId = a.doctorId && String(a.doctorId) === String(selectedDoctor?.id);
                const sameName = a.doctorName && selectedDoctor?.name &&
                    String(a.doctorName).toLowerCase() === String(selectedDoctor.name).toLowerCase();
                return (sameId || sameName) &&
                    String(a.appointmentDate || a.date || '').slice(0, 10) === dateStr &&
                    !['cancelled', 'completed'].includes(String(a.status || '').toLowerCase());
            });
            if (dup) {
                Alert.alert(
                    'Already Booked',
                    `You already have an appointment with Dr. ${selectedDoctor?.name} on ${dateStr}.`,
                    [
                        { text: 'OK', style: 'cancel' },
                        { text: 'View Appointments', onPress: () => router.push('/UpcomingAppointments') },
                    ]
                );
                return;
            }

            if (selectedReport) await uploadReport();

            const finalReason = bookingFor === 'family'
                ? `[For: ${familyMemberName.trim()}${familyRelation.trim() ? ` (${familyRelation.trim()})` : ''}] ${reason.trim()}`
                : `[${consultType}] ${reason.trim()}`;

            const response = await bookAppointment({
                doctorId: selectedDoctor?.id,
                slotId,
                appointmentDate: dateStr,
                reasonOfAppointment: finalReason,
            });
            if (response?.success === false || !response?.appointmentId) {
                throw new Error(response?.message || 'Booking not confirmed by server.');
            }

            setConfirmedAppointmentId(String(response.appointmentId));

            await scheduleAppointmentReminder({
                id: String(response.appointmentId),
                role: 'patient',
                appointmentDate: dateStr,
                slotTime,
                doctorName: selectedDoctor?.name,
            });

            setSlots(prev => prev.filter(s => (s.id || s._id) !== (selectedTimeSlot.id || selectedTimeSlot._id)));
            setShowSuccess(true);
        } catch (error: any) {
            const status = error?.response?.status;
            const msg = error.response?.data?.message || error.response?.data?.detail || error.message || 'Could not confirm.';
            if (status === 409) {
                const refreshed = await getAvailableSlots(String(selectedDoctor?.id), dateStr).catch(() => []);
                setSlots(refreshed); setSelectedTimeSlot(null);
                Alert.alert('Slot Conflict', msg || 'This slot is no longer available.');
                return;
            }
            Alert.alert('Booking Failed', msg);
        } finally {
            setLoading(false);
        }
    };

    // ═══════════════════════════════════════════════════════════════
    //  RENDER HELPERS
    // ═══════════════════════════════════════════════════════════════

    const renderHeader = () => (
        <View style={styles.header}>
            <TouchableOpacity onPress={goBack}>
                <Ionicons name="arrow-back" size={24} color="#1A237E" />
            </TouchableOpacity>
            <View style={styles.headerCenter}>
                <Text style={styles.headerTitle}>Book Appointment</Text>
                <Text style={styles.stepHint}>{STEP_LABELS[step - 1]} • Step {step} of 4</Text>
            </View>
            <View style={{ width: 24 }} />
        </View>
    );

    const renderStepper = () => (
        <View style={styles.stepperCard}>
            {STEP_LABELS.map((label, i) => {
                const idx = i + 1;
                const active = idx <= step;
                return (
                    <View key={label} style={styles.stepperItem}>
                        <View style={[styles.stepDot, active && styles.stepDotActive]}>
                            <Text style={[styles.stepDotText, active && styles.stepDotTextActive]}>{idx}</Text>
                        </View>
                        <Text style={[styles.stepLabel, active && styles.stepLabelActive]} numberOfLines={1}>{label}</Text>
                        {i < STEP_LABELS.length - 1 && <View style={[styles.stepLine, idx < step && styles.stepLineActive]} />}
                    </View>
                );
            })}
        </View>
    );

    // ─── STEP 1: Discovery ───────────────────────────────────────
    const renderDiscovery = () => (
        <Animated.View entering={FadeInUp} style={styles.stepContainer}>
            <Text style={styles.sectionTitle}>Find the right care fast</Text>
            <Text style={styles.sectionSub}>Search by doctor, hospital, or speciality — or pick a health concern below.</Text>

            {/* Universal Search Bar */}
            <View style={styles.searchBox}>
                <Ionicons name="search" size={18} color="#64748B" />
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search doctor, hospital, speciality..."
                    placeholderTextColor="#94A3B8"
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    autoCorrect={false}
                    returnKeyType="search"
                    onSubmitEditing={() => {
                        setSelectedConcern(null);
                        setStep(2);
                    }}
                />
                {searchQuery ? (
                    <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Ionicons name="close-circle" size={18} color="#94A3B8" />
                    </TouchableOpacity>
                ) : null}
            </View>

            {/* Live instant search results preview */}
            {searchQuery.trim().length > 0 && (
                <View style={styles.quickSearchCard}>
                    {quickSearchMatches.slice(0, 3).map(doc => (
                        <TouchableOpacity key={doc.id} style={styles.quickSearchRow} onPress={() => handleDoctorSelect(doc)}>
                            <FontAwesome5 name="user-md" size={15} color="#1A237E" />
                            <View style={{ flex: 1, marginLeft: 10 }}>
                                <Text style={styles.quickSearchTitle}>Dr. {doc.name}</Text>
                                <Text style={styles.quickSearchSub} numberOfLines={1}>{doc.specialty} • {doc.hospitalName}</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={16} color="#64748B" />
                        </TouchableOpacity>
                    ))}
                    <TouchableOpacity style={styles.quickSearchViewAll} onPress={() => { setSelectedConcern(null); setStep(2); }}>
                        <Text style={styles.quickSearchViewAllText}>
                            {quickSearchMatches.length > 0
                                ? `See all ${quickSearchMatches.length} matching doctor${quickSearchMatches.length !== 1 ? 's' : ''}`
                                : 'Browse all doctors'}
                        </Text>
                        <Ionicons name="arrow-forward" size={15} color="#1A237E" />
                    </TouchableOpacity>
                </View>
            )}

            {/* Health Concern grid */}
            <Text style={styles.fieldLabel}>What is your concern?</Text>
            <View style={styles.concernGrid}>
                {HEALTH_CONCERNS.map(concern => (
                    <TouchableOpacity
                        key={concern.id}
                        style={[styles.concernCard, selectedConcern === concern.id && styles.concernCardActive]}
                        onPress={() => handleConcernSelect(concern)}
                        activeOpacity={0.8}
                    >
                        <View style={[styles.concernIcon, { backgroundColor: `${concern.color}18` }]}>
                            <FontAwesome5 name={concern.icon} size={18} color={selectedConcern === concern.id ? '#fff' : concern.color} />
                        </View>
                        <Text style={[styles.concernLabel, selectedConcern === concern.id && styles.activeText]} numberOfLines={2}>
                            {concern.label}
                        </Text>
                    </TouchableOpacity>
                ))}
            </View>

            {/* Care Types (Hospital / Clinic / Diagnostic Lab / Home Visit) */}
            <Text style={[styles.fieldLabel, { marginTop: 10 }]}>Or choose where to book</Text>
            <View style={styles.careTypeGrid}>
                {CARE_TYPES.map(care => (
                    <TouchableOpacity
                        key={care.id}
                        style={[styles.careTypeCard, !care.available && styles.careTypeDisabled]}
                        onPress={() => handleCareTypeSelect(care)}
                        activeOpacity={0.8}
                    >
                        <View style={styles.careTypeTop}>
                            <View style={[styles.careTypeIcon, { backgroundColor: `${care.color}16` }]}>
                                <Ionicons name={care.icon as any} size={18} color={care.color} />
                            </View>
                            {!care.available && (
                                <View style={styles.comingSoonPill}>
                                    <Text style={styles.comingSoonText}>Soon</Text>
                                </View>
                            )}
                        </View>
                        <Text style={styles.careTypeLabel}>{care.label}</Text>
                        <Text style={styles.careTypeSub}>{care.description}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            {/* AI symptom match */}
            <View style={styles.divider}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>UNSURE WHICH DOCTOR? ASK AI</Text>
                <View style={styles.dividerLine} />
            </View>

            <View style={styles.aiBox}>
                <TextInput
                    style={styles.aiInput}
                    placeholder="Describe symptoms (e.g., 'sharp back pain since yesterday')..."
                    placeholderTextColor="#94A3B8"
                    multiline
                    value={reason}
                    onChangeText={setReason}
                />
                <TouchableOpacity style={styles.aiBtn} onPress={handleAiMatch} disabled={aiMatching}>
                    {aiMatching ? <ActivityIndicator color="#fff" size="small" /> : (
                        <>
                            <FontAwesome5 name="robot" size={16} color="#fff" />
                            <Text style={styles.aiBtnText}>Match Concern with AI</Text>
                        </>
                    )}
                </TouchableOpacity>
            </View>

            {/* Quick links */}
            <View style={styles.quickLinkRow}>
                <TouchableOpacity
                    style={styles.quickLink}
                    onPress={() => router.push({ pathname: '/NearbyHospitals', params: { automated: 'true' } })}
                >
                    <Ionicons name="business" size={16} color="#1A237E" />
                    <Text style={styles.quickLinkText}>Hospitals Near Me</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.quickLink, { borderColor: '#047857', backgroundColor: '#ECFDF5' }]}
                    onPress={() => { resetAllFilters(); setStep(2); }}
                >
                    <FontAwesome5 name="user-md" size={14} color="#047857" />
                    <Text style={[styles.quickLinkText, { color: '#047857' }]}>Browse All Doctors</Text>
                </TouchableOpacity>
            </View>
        </Animated.View>
    );

    // ─── STEP 2: Doctor & Hospital selection ─────────────────────
    const renderDoctorResults = () => (
        <Animated.View entering={SlideInRight} style={styles.stepContainer}>
            {/* Search bar */}
            <View style={styles.searchBox}>
                <Ionicons name="search" size={18} color="#64748B" />
                <TextInput
                    style={styles.searchInput}
                    placeholder="Search doctor, hospital, speciality..."
                    placeholderTextColor="#94A3B8"
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    autoCorrect={false}
                    returnKeyType="search"
                />
                {searchQuery ? (
                    <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Ionicons name="close-circle" size={18} color="#94A3B8" />
                    </TouchableOpacity>
                ) : null}
            </View>

            {/* Hospital Filter Row (supports Hospital -> Speciality -> Doctor path) */}
            {hospitalOptions.length > 1 && (
                <View style={styles.filterGroup}>
                    <Text style={styles.filterGroupLabel}>Filter by Hospital</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll} contentContainerStyle={styles.filterScrollRow}>
                        {hospitalOptions.map(hosp => {
                            const active = selectedHospital === hosp;
                            return (
                                <TouchableOpacity
                                    key={hosp}
                                    style={[styles.filterPill, active && styles.filterPillActive]}
                                    onPress={() => setSelectedHospital(hosp)}
                                >
                                    <Ionicons name="business-outline" size={12} color={active ? '#fff' : '#1A237E'} />
                                    <Text style={[styles.filterPillText, active && styles.activeText]} numberOfLines={1}>
                                        {hosp === 'All' ? 'All Hospitals' : hosp}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {/* Speciality Filter Row (scoped to selected hospital when picked!) */}
            {specialityOptions.length > 1 && (
                <View style={styles.filterGroup}>
                    <Text style={styles.filterGroupLabel}>
                        {selectedHospital !== 'All' ? `Specialities at ${selectedHospital}` : 'Filter by Speciality'}
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll} contentContainerStyle={styles.filterScrollRow}>
                        {specialityOptions.map(spec => {
                            const active = selectedSpecialtyFilter === spec;
                            return (
                                <TouchableOpacity
                                    key={spec}
                                    style={[styles.specPill, active && styles.specPillActive]}
                                    onPress={() => {
                                        setSelectedSpecialtyFilter(spec);
                                        if (spec !== 'All') setSelectedConcern(null);
                                    }}
                                >
                                    <Text style={[styles.specPillText, active && styles.activeText]}>{spec}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {/* Sort pills */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll} contentContainerStyle={styles.sortRow}>
                {([['distance', 'navigate', 'Nearest'] as const, ['rating', 'star', 'Top Rated'] as const, ['slots', 'time', 'Available'] as const]).map(([key, icon, label]) => (
                    <TouchableOpacity key={key} style={[styles.sortPill, sortBy === key && styles.sortPillActive]} onPress={() => setSortBy(key)}>
                        <Ionicons name={icon as any} size={12} color={sortBy === key ? '#fff' : '#1A237E'} />
                        <Text style={[styles.sortPillText, sortBy === key && styles.sortPillTextActive]}>{label}</Text>
                    </TouchableOpacity>
                ))}
                {!userCoords && (
                    <TouchableOpacity style={styles.gpsPill} onPress={enableGpsDistance}>
                        <Ionicons name="locate" size={12} color="#047857" />
                        <Text style={styles.gpsPillText}>Enable GPS</Text>
                    </TouchableOpacity>
                )}
                {(selectedConcern || selectedHospital !== 'All' || selectedSpecialtyFilter !== 'All' || selectedCareType !== 'all' || searchQuery) && (
                    <TouchableOpacity style={styles.clearFilter} onPress={resetAllFilters}>
                        <Ionicons name="close" size={14} color="#DC2626" />
                        <Text style={styles.clearFilterText}>Reset</Text>
                    </TouchableOpacity>
                )}
            </ScrollView>

            {/* Results count */}
            <Text style={styles.resultsCount}>
                {loadingDoctors ? 'Loading doctors...' : `${filteredDoctorList.length} doctor${filteredDoctorList.length !== 1 ? 's' : ''} found`}
            </Text>

            {/* Doctor list */}
            {loadingDoctors ? (
                <View style={styles.emptyBox}>
                    <ActivityIndicator size="large" color="#1A237E" />
                    <Text style={styles.emptyTitle}>Finding doctors...</Text>
                </View>
            ) : filteredDoctorList.length === 0 ? (
                <View style={styles.emptyBox}>
                    <Ionicons name="people-outline" size={56} color="#CBD5E1" />
                    <Text style={styles.emptyTitle}>No doctors found</Text>
                    <Text style={styles.emptySub}>
                        {searchQuery
                            ? `No matches for "${searchQuery}". Try clearing filters or searching another area.`
                            : 'No doctors match this combination of hospital and speciality.'}
                    </Text>
                    <View style={styles.emptyActionRow}>
                        <TouchableOpacity style={styles.emptyPrimaryBtn} onPress={resetAllFilters}>
                            <Text style={styles.emptyPrimaryBtnText}>Show All Doctors</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.emptySecondaryBtn}
                            onPress={() => router.push({ pathname: '/NearbyHospitals', params: { automated: 'true' } })}
                        >
                            <Text style={styles.emptySecondaryBtnText}>Nearby Hospitals</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            ) : (
                <View style={{ gap: 12 }}>
                    {filteredDoctorList.map(doc => {
                        const freeSlots = (doc.availableSlots || []).filter((s: any) => s.status !== 'booked').length;
                        return (
                            <TouchableOpacity key={doc.id} style={styles.drCard} onPress={() => handleDoctorSelect(doc)} activeOpacity={0.85}>
                                <View style={styles.drRow}>
                                    <View style={styles.drAvatar}>
                                        <FontAwesome5 name="user-md" size={24} color="#1A237E" />
                                    </View>
                                    <View style={styles.drInfo}>
                                        <View style={styles.drTitleRow}>
                                            <Text style={styles.drName} numberOfLines={1}>Dr. {doc.name}</Text>
                                            {doc.distance != null && (
                                                <View style={styles.distBadge}>
                                                    <Ionicons name="location" size={10} color="#047857" />
                                                    <Text style={styles.distText}>{doc.distance < 1 ? `${Math.round(doc.distance * 1000)} m` : `${doc.distance.toFixed(1)} km`}</Text>
                                                </View>
                                            )}
                                        </View>
                                        <Text style={styles.drSpec}>{doc.specialty} • {doc.exp}</Text>
                                        <Text style={styles.drHospital} numberOfLines={1}>{doc.hospitalName}</Text>
                                        <View style={styles.drMeta}>
                                            <Ionicons name="star" size={13} color="#FFD700" />
                                            <Text style={styles.drRating}>{doc.rating}</Text>
                                            <View style={[styles.slotBadge, !freeSlots && styles.slotBadgeEmpty]}>
                                                <Ionicons name="time-outline" size={11} color={freeSlots ? '#047857' : '#94A3B8'} />
                                                <Text style={[styles.slotBadgeText, !freeSlots && { color: '#94A3B8' }]}>
                                                    {freeSlots ? `${freeSlots} slot${freeSlots > 1 ? 's' : ''}` : 'Request slot'}
                                                </Text>
                                            </View>
                                        </View>
                                    </View>
                                    <Text style={styles.feeText}>₹{doc.fee}</Text>
                                </View>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            )}
        </Animated.View>
    );

    // ─── STEP 3: Slot selection ──────────────────────────────────
    const renderSlotSelection = () => (
        <Animated.View entering={SlideInRight} style={styles.stepContainer}>
            {/* Doctor summary card */}
            {selectedDoctor && (
                <View style={styles.selectedDrCard}>
                    <FontAwesome5 name="user-md" size={18} color="#1A237E" />
                    <View style={{ marginLeft: 12, flex: 1 }}>
                        <Text style={styles.selectedDrName}>Dr. {selectedDoctor.name}</Text>
                        <Text style={styles.selectedDrSub}>{selectedDoctor.specialty} • {selectedDoctor.hospitalName}</Text>
                    </View>
                    <TouchableOpacity onPress={() => setStep(2)}>
                        <Text style={styles.changeDrText}>Change</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Consult type toggle */}
            <Text style={styles.fieldLabel}>Consultation Type</Text>
            <View style={styles.consultRow}>
                {['In-Person', 'Tele-Consult'].map(t => (
                    <TouchableOpacity key={t} style={[styles.consultBtn, consultType === t && styles.consultBtnActive]} onPress={() => setConsultType(t)}>
                        <Ionicons name={t === 'In-Person' ? 'business' : 'videocam'} size={20} color={consultType === t ? '#fff' : '#1A237E'} />
                        <Text style={[styles.consultBtnText, consultType === t && styles.activeText]}>{t}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            {/* Quick date pills */}
            {doctorAvailableDates.length > 0 && (
                <View style={{ marginBottom: 14 }}>
                    <Text style={styles.fieldLabel}>Available Dates</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
                        {doctorAvailableDates.map(dateStr => {
                            const isSelected = toDateString(selectedDate) === dateStr;
                            const pool = (selectedDoctor?.availableSlots?.length ? selectedDoctor.availableSlots : passedAvailability) || [];
                            const count = pool.filter((s: any) => (s.bookingDate || s.date) === dateStr && s.status !== 'booked' && !isSlotPassed(dateStr, s.slotTime || s.time)).length;
                            return (
                                <TouchableOpacity key={dateStr} style={[styles.datePill, isSelected && styles.datePillActive]} onPress={() => { setSelectedDate(new Date(`${dateStr}T00:00:00`)); setSelectedTimeSlot(null); }}>
                                    <Text style={[styles.datePillLabel, isSelected && { color: '#fff' }]}>{formatSlotDateBadge(dateStr)}</Text>
                                    <Text style={[styles.datePillCount, isSelected && { color: '#A7F3D0' }]}>{count} slot{count !== 1 ? 's' : ''}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {/* Date picker trigger */}
            <TouchableOpacity style={styles.datePickerBtn} onPress={() => setShowDatePicker(true)}>
                <Ionicons name="calendar" size={18} color="#1A237E" />
                <Text style={styles.datePickerText}>{formatSlotDateFull(toDateString(selectedDate))}</Text>
                <Ionicons name="chevron-down" size={16} color="#64748B" style={{ marginLeft: 'auto' }} />
            </TouchableOpacity>
            {showDatePicker && (
                <DateTimePicker value={selectedDate} mode="date" minimumDate={new Date()} onChange={(_, d) => { setShowDatePicker(false); if (d) { setSelectedDate(d); setSelectedTimeSlot(null); } }} />
            )}

            {/* Slots */}
            <View style={styles.slotHeaderRow}>
                <Text style={styles.fieldLabel}>Available Slots</Text>
                {loadingSlots && <ActivityIndicator size="small" color="#1A237E" />}
            </View>

            {loadingSlots ? (
                <View style={styles.emptyBox}><ActivityIndicator size="large" color="#1A237E" /><Text style={styles.emptyTitle}>Loading slots...</Text></View>
            ) : groupedSlots.length === 0 ? (
                <View style={styles.emptyBox}>
                    <Ionicons name="time-outline" size={36} color="#94A3B8" />
                    <Text style={styles.emptyTitle}>No Slots on This Date</Text>
                    <Text style={styles.emptySub}>
                        {doctorAvailableDates.length > 0
                            ? 'Tap an available date pill above to view published slots.'
                            : 'This doctor has not published any upcoming slots yet.'}
                    </Text>
                    {doctorAvailableDates.length === 0 && (
                        <TouchableOpacity style={styles.requestSlotBtn} onPress={handleRequestAppointmentFallback}>
                            <Ionicons name="chatbubble-ellipses-outline" size={16} color="#fff" />
                            <Text style={styles.requestSlotText}>Request Appointment</Text>
                        </TouchableOpacity>
                    )}
                </View>
            ) : (
                groupedSlots.map(group => (
                    <View key={group.label} style={styles.slotGroup}>
                        <View style={styles.slotGroupHeader}>
                            <Ionicons name={group.icon as any} size={16} color="#64748B" />
                            <Text style={styles.slotGroupLabel}>{group.label}</Text>
                            <Text style={styles.slotGroupCount}>{group.slots.length} slot{group.slots.length > 1 ? 's' : ''}</Text>
                        </View>
                        <View style={styles.slotGrid}>
                            {group.slots.map((s: any) => {
                                const isSelected = (selectedTimeSlot?.id || selectedTimeSlot?._id) === (s.id || s._id);
                                return (
                                    <TouchableOpacity
                                        key={s._id || s.id}
                                        disabled={s.status !== 'available'}
                                        style={[styles.slotBtn, isSelected && styles.slotBtnActive, s.status !== 'available' && styles.slotBtnDisabled]}
                                        onPress={() => setSelectedTimeSlot(s)}
                                    >
                                        <Ionicons name={s.mode === 'token' ? 'ticket-outline' : 'time-outline'} size={12} color={isSelected ? '#fff' : s.status !== 'available' ? '#94A3B8' : '#1A237E'} style={{ marginRight: 3 }} />
                                        <Text style={[styles.slotBtnText, isSelected && styles.activeText, s.status !== 'available' && { color: '#94A3B8' }]}>
                                            {s.mode === 'token' && s.tokenNumber
                                                ? `#${s.tokenNumber} • ~${formatTime12Hour(s.slotTime || s.time)}`
                                                : formatTime12Hour(s.slotTime || s.time)}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>
                ))
            )}

            {selectedTimeSlot && (
                <TouchableOpacity style={styles.nextBtn} onPress={goNext}>
                    <Text style={styles.nextBtnText}>Review & Confirm</Text>
                </TouchableOpacity>
            )}
        </Animated.View>
    );

    // ─── STEP 4: Confirm ─────────────────────────────────────────
    const renderConfirm = () => (
        <View style={styles.stepContainer}>
            <Text style={styles.sectionTitle}>Confirm Your Appointment</Text>

            {/* Profile Completeness Gate Banner */}
            {patientProfile && profileFields.pct < 100 && (
                <View style={styles.profileWarnCard}>
                    <Ionicons name="alert-circle" size={20} color="#B45309" />
                    <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={styles.profileWarnTitle}>
                            {profileFields.missingCore ? 'Profile incomplete (Name & Phone required)' : `Profile ${profileFields.pct}% complete`}
                        </Text>
                        <Text style={styles.profileWarnSub}>Doctors rely on accurate contact and age details.</Text>
                    </View>
                    <TouchableOpacity style={styles.profileWarnBtn} onPress={() => router.push('/EditProfile')}>
                        <Text style={styles.profileWarnBtnText}>Complete</Text>
                    </TouchableOpacity>
                </View>
            )}

            <View style={styles.summaryCard}>
                <SummaryRow label="Doctor" value={`Dr. ${selectedDoctor?.name || '—'}`} />
                <SummaryRow label="Speciality" value={selectedDoctor?.specialty || 'General Physician'} />
                <SummaryRow label="Hospital" value={selectedDoctor?.hospitalName || '—'} />
                <SummaryRow label="Type" value={consultType} />
                <SummaryRow label="Date" value={formatSlotDateFull(selectedTimeSlot?.bookingDate || selectedTimeSlot?.date || toDateString(selectedDate))} />
                <SummaryRow label="Time" value={formatTime12Hour(selectedTimeSlot?.slotTime || selectedTimeSlot?.time)} />
                <SummaryRow label="Patient" value={patientProfile?.name || 'Not added'} />
                <SummaryRow label="Contact" value={patientProfile?.phoneNumber || patientProfile?.number || 'Not added'} />
            </View>

            {/* Booking for Myself vs Family Member */}
            <Text style={styles.fieldLabel}>Booking For</Text>
            <View style={styles.bookingForRow}>
                {([['self', 'Myself'], ['family', 'Family Member']] as const).map(([key, label]) => (
                    <TouchableOpacity
                        key={key}
                        style={[styles.bookingForPill, bookingFor === key && styles.bookingForPillActive]}
                        onPress={() => setBookingFor(key)}
                    >
                        <Ionicons name={key === 'self' ? 'person' : 'people'} size={15} color={bookingFor === key ? '#fff' : '#1A237E'} />
                        <Text style={[styles.bookingForText, bookingFor === key && styles.activeText]}>{label}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            {bookingFor === 'family' && (
                <View style={styles.familyInputsRow}>
                    <TextInput
                        style={[styles.familyInput, { flex: 1.3 }]}
                        placeholder="Family member name *"
                        placeholderTextColor="#94A3B8"
                        value={familyMemberName}
                        onChangeText={setFamilyMemberName}
                    />
                    <TextInput
                        style={[styles.familyInput, { flex: 1 }]}
                        placeholder="Relation (e.g. Mother)"
                        placeholderTextColor="#94A3B8"
                        value={familyRelation}
                        onChangeText={setFamilyRelation}
                    />
                </View>
            )}

            <Text style={styles.fieldLabel}>Reason for Visit *</Text>
            <TextInput
                style={styles.reasonInput}
                placeholder="Describe your symptoms or concern..."
                placeholderTextColor="#94A3B8"
                value={reason}
                onChangeText={setReason}
                multiline
                textAlignVertical="top"
            />

            {/* Optional report */}
            <TouchableOpacity style={styles.reportBtn} onPress={pickReport}>
                <Ionicons name="document-attach-outline" size={20} color="#1A237E" />
                <View style={{ marginLeft: 10, flex: 1 }}>
                    <Text style={styles.reportBtnTitle}>{selectedReport ? selectedReport.name : 'Optional: Attach a report'}</Text>
                    <Text style={styles.reportBtnSub}>PDF or image, shared with this doctor</Text>
                </View>
                {selectedReport && (
                    <TouchableOpacity onPress={() => setSelectedReport(null)}>
                        <Ionicons name="close-circle" size={20} color="#EF4444" />
                    </TouchableOpacity>
                )}
            </TouchableOpacity>

            <TouchableOpacity style={[styles.confirmBtn, loading && { opacity: 0.7 }]} onPress={handleBooking} disabled={loading}>
                {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmBtnText}>Confirm Appointment</Text>}
            </TouchableOpacity>
        </View>
    );

    // ═══════════════════════════════════════════════════════════════
    //  MAIN RENDER
    // ═══════════════════════════════════════════════════════════════
    return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.container}>
            {renderHeader()}
            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                {renderStepper()}
                {step === 1 && renderDiscovery()}
                {step === 2 && renderDoctorResults()}
                {step === 3 && renderSlotSelection()}
                {step === 4 && renderConfirm()}
            </ScrollView>

            {/* Success modal */}
            <Modal visible={showSuccess} transparent animationType="fade">
                <View style={styles.modalOverlay}>
                    <Animated.View entering={ZoomIn} style={styles.successBox}>
                        <Ionicons name="checkmark-circle" size={80} color="#4CAF50" />
                        <Text style={styles.successTitle}>Booking Verified!</Text>
                        <Text style={styles.successMsg}>
                            Confirmed Dr. {selectedDoctor?.name}{'\n'}
                            on {formatSlotDateFull(selectedTimeSlot?.bookingDate || selectedTimeSlot?.date || toDateString(selectedDate))} at {formatTime12Hour(selectedTimeSlot?.slotTime || selectedTimeSlot?.time)}
                        </Text>
                        <View style={styles.qrBox}>
                            <Ionicons name="qr-code" size={100} color="#333" />
                            <Text style={styles.qrText}>Booking ID: MED-{confirmedAppointmentId || 'CONFIRMED'}</Text>
                        </View>
                        <TouchableOpacity style={styles.viewAppsBtn} onPress={() => { setShowSuccess(false); router.replace('/UpcomingAppointments'); }}>
                            <Text style={styles.viewAppsBtnText}>View My Appointments</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.doneBtn} onPress={() => { setShowSuccess(false); router.replace('/PatientDashboard'); }}>
                            <Text style={styles.doneBtnText}>Back to Dashboard</Text>
                        </TouchableOpacity>
                    </Animated.View>
                </View>
            </Modal>
        </KeyboardAvoidingView>
    );
}

// ─── Helper component ────────────────────────────────────────────
const SummaryRow = ({ label, value }: { label: string; value: string }) => (
    <View style={styles.summaryRow}>
        <Text style={styles.summaryLabel}>{label}</Text>
        <Text style={styles.summaryValue}>{value}</Text>
    </View>
);

// ═══════════════════════════════════════════════════════════════════
//  STYLES
// ═══════════════════════════════════════════════════════════════════
const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F8FAFC' },
    scrollContent: { padding: 20, paddingBottom: 40 },
    horizontalScroll: { flexGrow: 0, flexShrink: 0 },

    // ── Header ──
    header: { flexDirection: 'row', alignItems: 'center', padding: 20, paddingTop: Platform.OS === 'ios' ? 60 : 48, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
    headerCenter: { flex: 1, alignItems: 'center' },
    headerTitle: { fontSize: 18, fontWeight: '900', color: '#1A237E' },
    stepHint: { fontSize: 12, color: '#64748B', marginTop: 2 },

    // ── Stepper ──
    stepperCard: { backgroundColor: '#fff', borderRadius: 16, padding: 12, marginBottom: 18, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0' },
    stepperItem: { flex: 1, alignItems: 'center', flexDirection: 'row' },
    stepDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0' },
    stepDotActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    stepDotText: { color: '#64748B', fontWeight: '900', fontSize: 11 },
    stepDotTextActive: { color: '#fff' },
    stepLabel: { color: '#64748B', fontSize: 10, fontWeight: '800', marginLeft: 4, flexShrink: 1 },
    stepLabelActive: { color: colors.primary },
    stepLine: { flex: 1, height: 2, backgroundColor: '#E2E8F0', marginHorizontal: 4 },
    stepLineActive: { backgroundColor: colors.primary },

    // ── Generic ──
    stepContainer: { flex: 1 },
    sectionTitle: { fontSize: 22, fontWeight: '900', color: '#1E293B', marginBottom: 6 },
    sectionSub: { fontSize: 13, color: '#64748B', marginBottom: 16, lineHeight: 19 },
    fieldLabel: { fontSize: 14, fontWeight: '900', color: '#1A237E', marginBottom: 10 },
    activeText: { color: '#fff' },
    nextBtn: { backgroundColor: '#16A34A', padding: 16, borderRadius: 14, alignItems: 'center', marginTop: 24 },
    nextBtnText: { color: '#fff', fontSize: 16, fontWeight: '900' },

    // ── Quick search preview (Step 1) ──
    quickSearchCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#C7D2FE', marginBottom: 16, overflow: 'hidden' },
    quickSearchRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
    quickSearchTitle: { fontSize: 14, fontWeight: '800', color: '#1E293B' },
    quickSearchSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
    quickSearchViewAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, backgroundColor: '#EEF2FF' },
    quickSearchViewAllText: { fontSize: 12, fontWeight: '900', color: '#1A237E' },

    // ── Concern grid (Step 1) ──
    concernGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    concernCard: { width: '31%', backgroundColor: '#fff', borderRadius: 16, paddingVertical: 14, paddingHorizontal: 6, alignItems: 'center', marginBottom: 10, borderWidth: 1, borderColor: '#E2E8F0', elevation: 2, shadowColor: '#1E293B', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6 },
    concernCardActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    concernIcon: { width: 42, height: 42, borderRadius: 14, justifyContent: 'center', alignItems: 'center', marginBottom: 8 },
    concernLabel: { fontSize: 11, fontWeight: '800', color: '#1E293B', textAlign: 'center', lineHeight: 14 },

    // ── Care Types (Step 1) ──
    careTypeGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
    careTypeCard: { width: '48.5%', backgroundColor: '#fff', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#E2E8F0' },
    careTypeDisabled: { opacity: 0.72, backgroundColor: '#F8FAFC' },
    careTypeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    careTypeIcon: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
    comingSoonPill: { backgroundColor: '#F3E8FF', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
    comingSoonText: { color: '#7C3AED', fontSize: 10, fontWeight: '900' },
    careTypeLabel: { fontSize: 13, fontWeight: '900', color: '#1E293B' },
    careTypeSub: { fontSize: 11, color: '#64748B', marginTop: 2 },

    // ── AI Search (Step 1) ──
    aiBox: { backgroundColor: '#fff', borderRadius: 14, padding: 14, borderLeftWidth: 4, borderLeftColor: '#16A34A', elevation: 3, shadowColor: '#1E293B', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 8, marginBottom: 6 },
    aiInput: { fontSize: 14, color: '#333', marginBottom: 12, minHeight: 50, textAlignVertical: 'top' },
    aiBtn: { backgroundColor: '#1A237E', paddingVertical: 11, paddingHorizontal: 18, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    aiBtnText: { color: '#fff', fontWeight: '900', fontSize: 13 },
    divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 18 },
    dividerLine: { flex: 1, height: 1, backgroundColor: '#E2E8F0' },
    dividerText: { marginHorizontal: 10, fontSize: 10, color: '#64748B', fontWeight: '900' },

    quickLinkRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
    quickLink: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 14, borderRadius: 12, backgroundColor: '#E0E7FF', borderWidth: 1, borderColor: '#C7D2FE', gap: 8 },
    quickLinkText: { color: '#1A237E', fontWeight: '900', fontSize: 13 },

    // ── Search & Filters (Step 2) ──
    searchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 14, height: 48, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 12 },
    searchInput: { flex: 1, marginLeft: 8, fontSize: 14, color: '#1E293B', fontWeight: '600' },
    filterGroup: { marginBottom: 10 },
    filterGroupLabel: { fontSize: 11, fontWeight: '800', color: '#64748B', marginBottom: 6 },
    filterScrollRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    filterPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#fff', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: '#CBD5E1', maxWidth: 210 },
    filterPillActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    filterPillText: { fontSize: 12, fontWeight: '800', color: '#1A237E' },
    specPill: { backgroundColor: '#fff', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: '#E2E8F0' },
    specPillActive: { backgroundColor: '#047857', borderColor: '#047857' },
    specPillText: { fontSize: 12, fontWeight: '800', color: '#475569' },
    sortRow: { flexDirection: 'row', gap: 8, marginBottom: 12, alignItems: 'center' },
    sortPill: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF2FF', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7, gap: 4 },
    sortPillActive: { backgroundColor: '#1A237E' },
    sortPillText: { fontSize: 12, fontWeight: '800', color: '#1A237E' },
    sortPillTextActive: { color: '#fff' },
    gpsPill: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ECFDF5', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7, gap: 4, borderWidth: 1, borderColor: '#A7F3D0' },
    gpsPillText: { fontSize: 12, fontWeight: '800', color: '#047857' },
    clearFilter: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7, gap: 4, borderWidth: 1, borderColor: '#FECACA' },
    clearFilterText: { fontSize: 12, fontWeight: '800', color: '#DC2626' },
    resultsCount: { color: '#64748B', fontSize: 12, fontWeight: '700', marginBottom: 12 },

    // ── Doctor cards (Step 2) ──
    drCard: { backgroundColor: '#fff', borderRadius: 18, padding: 16, borderWidth: 1, borderColor: '#E2E8F0', elevation: 3, shadowColor: '#1E293B', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 10 },
    drRow: { flexDirection: 'row', alignItems: 'center' },
    drAvatar: { width: 52, height: 52, borderRadius: 18, backgroundColor: '#EEF2FF', justifyContent: 'center', alignItems: 'center' },
    drInfo: { flex: 1, marginLeft: 12 },
    drTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    drName: { fontSize: 16, fontWeight: '900', color: '#1E293B', flex: 1 },
    distBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ECFDF5', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2, gap: 3, borderWidth: 1, borderColor: '#A7F3D0' },
    distText: { fontSize: 10, fontWeight: '800', color: '#047857' },
    drSpec: { fontSize: 12, color: '#64748B', marginTop: 2, fontWeight: '700' },
    drHospital: { fontSize: 11, color: '#94A3B8', marginTop: 1 },
    drMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 5, gap: 6 },
    drRating: { fontSize: 12, fontWeight: '800', color: '#1E293B' },
    slotBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#ECFDF5', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
    slotBadgeEmpty: { backgroundColor: '#F1F5F9' },
    slotBadgeText: { fontSize: 10, fontWeight: '800', color: '#047857' },
    feeText: { fontSize: 17, fontWeight: '900', color: '#4F46E5' },

    // ── Empty state ──
    emptyBox: { alignItems: 'center', justifyContent: 'center', padding: 26, marginTop: 14, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0' },
    emptyTitle: { fontSize: 16, fontWeight: '900', color: '#1E293B', marginTop: 12 },
    emptySub: { fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 6, lineHeight: 19 },
    emptyActionRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
    emptyPrimaryBtn: { backgroundColor: '#1A237E', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
    emptyPrimaryBtnText: { color: '#fff', fontSize: 12, fontWeight: '900' },
    emptySecondaryBtn: { backgroundColor: '#EEF2FF', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
    emptySecondaryBtnText: { color: '#1A237E', fontSize: 12, fontWeight: '900' },
    requestSlotBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#1A237E', paddingHorizontal: 18, paddingVertical: 12, borderRadius: 12, marginTop: 16 },
    requestSlotText: { color: '#fff', fontSize: 13, fontWeight: '900' },

    // ── Slot selection (Step 3) ──
    selectedDrCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF2FF', padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#C7D2FE', marginBottom: 18 },
    selectedDrName: { fontSize: 15, fontWeight: '900', color: '#1E293B' },
    selectedDrSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
    changeDrText: { color: '#1A237E', fontSize: 12, fontWeight: '900', marginLeft: 8 },
    consultRow: { flexDirection: 'row', gap: 12, marginBottom: 18 },
    consultBtn: { flex: 1, backgroundColor: '#fff', padding: 16, borderRadius: 14, alignItems: 'center', elevation: 2, borderWidth: 1, borderColor: '#E2E8F0', gap: 6 },
    consultBtnActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    consultBtnText: { fontWeight: '900', fontSize: 13, color: '#1E293B' },
    datePill: { backgroundColor: '#fff', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center', borderWidth: 1.5, borderColor: '#E2E8F0', minWidth: 100 },
    datePillActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    datePillLabel: { fontSize: 13, fontWeight: '800', color: '#1E293B', marginBottom: 2 },
    datePillCount: { fontSize: 11, color: '#059669', fontWeight: '700' },
    datePickerBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', padding: 14, borderRadius: 12, marginBottom: 16, borderWidth: 1, borderColor: '#E2E8F0' },
    datePickerText: { marginLeft: 10, fontSize: 14, fontWeight: '700', color: '#1E293B' },
    slotHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
    slotGroup: { marginBottom: 16 },
    slotGroupHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
    slotGroupLabel: { fontSize: 13, fontWeight: '900', color: '#475569' },
    slotGroupCount: { fontSize: 11, color: '#94A3B8', fontWeight: '700', marginLeft: 'auto' },
    slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    slotBtn: { backgroundColor: '#fff', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E2E8F0', minWidth: '30%' },
    slotBtnActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    slotBtnDisabled: { backgroundColor: '#F1F5F9', opacity: 0.5 },
    slotBtnText: { color: '#1A237E', fontWeight: '800', fontSize: 12 },

    // ── Confirm (Step 4) ──
    profileWarnCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 14, padding: 12, marginBottom: 16 },
    profileWarnTitle: { fontSize: 13, fontWeight: '900', color: '#92400E' },
    profileWarnSub: { fontSize: 11, color: '#B45309', marginTop: 2 },
    profileWarnBtn: { backgroundColor: '#B45309', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginLeft: 8 },
    profileWarnBtnText: { color: '#fff', fontSize: 11, fontWeight: '900' },
    summaryCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 18, borderWidth: 1, borderColor: '#E2E8F0' },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F8FAFC' },
    summaryLabel: { color: '#64748B', fontSize: 13, fontWeight: '700' },
    summaryValue: { color: '#1E293B', fontSize: 13, fontWeight: '900', maxWidth: '60%', textAlign: 'right' },
    bookingForRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
    bookingForPill: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, paddingVertical: 11 },
    bookingForPillActive: { backgroundColor: '#1A237E', borderColor: '#1A237E' },
    bookingForText: { fontSize: 13, fontWeight: '800', color: '#1A237E' },
    familyInputsRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
    familyInput: { backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderColor: '#E2E8F0', fontSize: 13, color: '#1E293B', fontWeight: '600' },
    reasonInput: { backgroundColor: '#fff', borderRadius: 12, padding: 15, minHeight: 100, marginBottom: 16, borderWidth: 1, borderColor: '#E2E8F0', fontSize: 14, color: '#1E293B', textAlignVertical: 'top' },
    reportBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF2FF', padding: 15, borderRadius: 12, borderWidth: 1, borderColor: '#C7D2FE', marginBottom: 10 },
    reportBtnTitle: { color: '#1A237E', fontWeight: '800', fontSize: 14 },
    reportBtnSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
    confirmBtn: { backgroundColor: '#4F46E5', padding: 18, borderRadius: 18, alignItems: 'center', marginTop: 16, elevation: 6, shadowColor: '#4F46E5', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.35, shadowRadius: 12 },
    confirmBtnText: { color: '#fff', fontSize: 17, fontWeight: '900' },

    // ── Success modal ──
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 30 },
    successBox: { backgroundColor: '#fff', padding: 28, borderRadius: 28, alignItems: 'center', width: '100%', elevation: 10 },
    successTitle: { fontSize: 24, fontWeight: '900', color: '#1A237E', marginVertical: 12 },
    successMsg: { textAlign: 'center', color: '#64748B', lineHeight: 22 },
    qrBox: { marginVertical: 20, alignItems: 'center' },
    qrText: { marginTop: 8, fontSize: 12, color: '#1A237E', fontWeight: '900' },
    viewAppsBtn: { backgroundColor: '#EEF2FF', paddingVertical: 13, width: '100%', borderRadius: 14, alignItems: 'center', marginBottom: 10 },
    viewAppsBtnText: { color: '#1A237E', fontWeight: '900', fontSize: 15 },
    doneBtn: { backgroundColor: '#1A237E', paddingVertical: 15, width: '100%', borderRadius: 14, alignItems: 'center' },
    doneBtnText: { color: '#fff', fontWeight: '900', fontSize: 16 },
});
