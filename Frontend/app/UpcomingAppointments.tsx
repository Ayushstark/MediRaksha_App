import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Platform,
} from 'react-native';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { Feather, FontAwesome5, Ionicons } from '@expo/vector-icons';
import { AppointmentTimeline } from '../components/ui/DomainCards';
import { AppChip } from '../components/ui/AppUI';
import {
  cancelAppointment,
  formatAppointmentDateTime,
  getAppointmentLiveStatus,
  getPatientAppointments,
  saveExpoPushToken,
  toDateString,
} from '../services/medirakshaApi';
import { scheduleAppointmentReminders } from '../services/appointmentReminders';

export default function UpcomingAppointments() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [liveStatusMap, setLiveStatusMap] = useState<Record<string, any>>({});

  useEffect(() => {
    if (Constants.appOwnership === 'expo') return;
    (async () => {
      try {
        const Notifications = await import('expo-notifications');
        const { status } = await Notifications.getPermissionsAsync();
        if (status === 'granted') {
          const token = (await Notifications.getExpoPushTokenAsync()).data;
          if (token) await saveExpoPushToken(token).catch(() => {});
        }
      } catch { /* ignore */ }
    })();
  }, []);

  const fetchAppointments = useCallback(async () => {
    try {
      const appRes = await getPatientAppointments();
      const activeAppointments = appRes.filter((appointment: any) =>
        !['cancelled', 'completed', 'missed'].includes(String(appointment.status || '').toLowerCase())
      );
      await scheduleAppointmentReminders(activeAppointments, 'patient');
      setAppointments(appRes);
    } catch (error: any) {
      console.warn('Upcoming appointments unavailable:', error?.response?.status || error?.message);
      Alert.alert('Unable to Load', 'Could not fetch your upcoming appointments right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchAppointments();
    }, [fetchAppointments])
  );

  // Smart appointment-day polling for live queue & ward-round pauses (18s while app active)
  useEffect(() => {
    const todayKey = toDateString(new Date());
    const todayActive = appointments.filter((a: any) => {
      const st = String(a.status || '').toLowerCase();
      const d = String(a.appointmentDate || a.date || '').slice(0, 10);
      return d === todayKey && ['pending', 'confirmed', 'in_progress', 'on_hold'].includes(st);
    });

    if (todayActive.length === 0) return;

    const refreshLive = async () => {
      if (AppState.currentState !== 'active') return;
      const results = await Promise.all(
        todayActive.map(async (a: any) => {
          const id = String(a.id || a._id);
          const live = await getAppointmentLiveStatus(id).catch(() => null);
          return [id, live] as const;
        })
      );
      setLiveStatusMap(prev => {
        const next = { ...prev };
        results.forEach(([id, live]) => {
          if (live) next[id] = live;
        });
        return next;
      });
    };

    refreshLive();
    const timer = setInterval(refreshLive, 18000);
    return () => clearInterval(timer);
  }, [appointments]);

  const sortedAppointments = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const q = searchQuery.trim().toLowerCase();

    return appointments
      .filter((appointment: any) => {
        const st = String(appointment.status || '').toLowerCase();
        if (statusFilter !== 'all' && st !== statusFilter) return false;

        if (q) {
          const docName = String(appointment.doctorName || appointment.doctor?.name || '').toLowerCase();
          const spec = String(appointment.doctorSpeciality || appointment.speciality || appointment.specialization || '').toLowerCase();
          const reason = String(appointment.reason || appointment.reasonOfAppointment || '').toLowerCase();
          const hosp = String(appointment.hospital || appointment.hospitalName || '').toLowerCase();
          const matches = docName.includes(q) || spec.includes(q) || reason.includes(q) || hosp.includes(q);
          if (!matches) return false;
        }

        const date = String(appointment.appointmentDate || appointment.date || '').slice(0, 10);
        if (!date) return true;
        if (['completed', 'missed', 'cancelled'].includes(st)) return true;
        return new Date(`${date}T00:00:00`).getTime() >= today.getTime();
      })
      .sort((a: any, b: any) =>
        `${a.appointmentDate || a.date || ''} ${a.slotTime || a.startTime || ''}`
          .localeCompare(`${b.appointmentDate || b.date || ''} ${b.slotTime || b.startTime || ''}`)
      );
  }, [appointments, statusFilter, searchQuery]);

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#1A237E" />
        <Text style={styles.loadingText}>Loading appointments...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient colors={['#1A237E', '#3762F0']} style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Feather name="arrow-left" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Upcoming Appointments</Text>
        <Text style={styles.headerSub}>Doctor, timing, status, and your booking details in one place.</Text>
      </LinearGradient>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.contentContainer} showsVerticalScrollIndicator={false}>
        <View style={styles.searchBar}>
          <Feather name="search" size={18} color="#64748B" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search doctor, speciality, hospital..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
            clearButtonMode="while-editing"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Feather name="x-circle" size={18} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>

        <ScrollView horizontal style={styles.filterScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {['all', 'pending', 'confirmed', 'completed', 'missed', 'cancelled'].map((status) => (
            <AppChip
              key={status}
              label={status.charAt(0).toUpperCase() + status.slice(1)}
              active={statusFilter === status}
              onPress={() => setStatusFilter(status)}
            />
          ))}
        </ScrollView>
        {sortedAppointments.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="calendar-outline" size={52} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No upcoming appointments</Text>
            <Text style={styles.emptySub}>Once you book a consultation, it will appear here with the details you submitted.</Text>
            <TouchableOpacity
              style={styles.bookButton}
              onPress={() => router.push('/BookAppointment')}
            >
              <Text style={styles.bookButtonText}>Book Appointment</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={styles.timelineTitle}>Care timeline</Text>
            <AppointmentTimeline appointments={sortedAppointments} />
            {sortedAppointments.map((appointment: any) => (
              <AppointmentCard
                key={appointment.id || appointment._id}
                appointment={appointment}
                liveStatus={liveStatusMap[String(appointment.id || appointment._id)]}
                busy={busyId === String(appointment.id || appointment._id)}
                onCancel={() => {
                  const id = String(appointment.id || appointment._id);
                  Alert.alert(
                    'Cancel Appointment',
                    `Cancel your appointment with Dr. ${appointment.doctorName || appointment.doctor?.name || 'Doctor'}? This frees the slot for others.`,
                    [
                      { text: 'Keep', style: 'cancel' },
                      {
                        text: 'Cancel Appointment',
                        style: 'destructive',
                        onPress: async () => {
                          try {
                            setBusyId(id);
                            await cancelAppointment(id);
                            setAppointments(prev => prev.filter(a => String(a.id || a._id) !== id));
                            Alert.alert('Cancelled', 'Your appointment has been cancelled.');
                          } catch (err: any) {
                            Alert.alert('Unable to Cancel', err?.response?.data?.message || 'Could not cancel this appointment.');
                          } finally {
                            setBusyId(null);
                          }
                        },
                      },
                    ]
                  );
                }}
                onReschedule={() => {
                  const id = String(appointment.id || appointment._id);
                  Alert.alert(
                    'Reschedule Appointment',
                    'Your current slot will be released so you can pick a new date and time with this doctor.',
                    [
                      { text: 'Keep Current', style: 'cancel' },
                      {
                        text: 'Reschedule',
                        onPress: async () => {
                          try {
                            setBusyId(id);
                            await cancelAppointment(id);
                            setAppointments(prev => prev.filter(a => String(a.id || a._id) !== id));
                            router.push({
                              pathname: '/BookAppointment',
                              params: {
                                doctorId: appointment.doctorId ? String(appointment.doctorId) : undefined,
                                doctorName: appointment.doctorName || appointment.doctor?.name,
                                specialty: appointment.doctorSpeciality || appointment.speciality || appointment.specialization,
                                hospitalName: appointment.hospital || appointment.hospitalName,
                              },
                            });
                          } catch (err: any) {
                            Alert.alert('Unable to Reschedule', err?.response?.data?.message || 'Could not release your current slot.');
                          } finally {
                            setBusyId(null);
                          }
                        },
                      },
                    ]
                  );
                }}
                onFollowUp={() => {
                  router.push({
                    pathname: '/BookAppointment',
                    params: {
                      doctorId: appointment.doctorId ? String(appointment.doctorId) : undefined,
                      doctorName: appointment.doctorName || appointment.doctor?.name,
                      specialty: appointment.doctorSpeciality || appointment.speciality || appointment.specialization,
                      hospitalName: appointment.hospital || appointment.hospitalName,
                    },
                  });
                }}
              />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const AppointmentCard = ({
  appointment,
  liveStatus,
  busy,
  onCancel,
  onReschedule,
  onFollowUp,
}: {
  appointment: any;
  liveStatus?: any;
  busy?: boolean;
  onCancel: () => void;
  onReschedule: () => void;
  onFollowUp: () => void;
}) => {
  const doctorName = appointment.doctorName || appointment.doctor?.name || 'Doctor';
  const speciality = appointment.doctorSpeciality || appointment.speciality || appointment.specialization || appointment.doctor?.speciality;
  const reason = appointment.reason || appointment.reasonOfAppointment || 'No reason was added while booking.';
  const status = String(liveStatus?.appointmentStatus || appointment.status || 'pending').toLowerCase();
  const appointmentType = appointment.consultType || appointment.type || appointment.appointmentType || 'Consultation';
  const isActive = status === 'pending' || status === 'confirmed' || status === 'in_progress' || status === 'on_hold';

  return (
    <View style={styles.appointmentCard}>
      <View style={styles.cardTop}>
        <View style={styles.doctorIcon}>
          <FontAwesome5 name="user-md" size={20} color="#1A237E" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.doctorName}>Dr. {doctorName}</Text>
          <Text style={styles.doctorMeta}>{speciality || appointmentType}</Text>
        </View>
        <View style={styles.statusPill}>
          <Text style={styles.statusText}>{status.replace('_', ' ')}</Text>
        </View>
      </View>

      <View style={styles.timeBox}>
        <Ionicons name="time-outline" size={18} color="#1A237E" />
        <Text style={styles.timeText}>
          {appointment.tokenNumber ? `Token #${appointment.tokenNumber} • ` : ''}
          {formatAppointmentDateTime(appointment)}
        </Text>
      </View>

      {liveStatus && isActive && (
        <View style={[
          styles.liveBanner,
          liveStatus.opdStatus === 'paused' && styles.liveBannerPaused,
          liveStatus.opdStatus === 'delayed' && styles.liveBannerDelayed,
        ]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={styles.liveBannerTitle}>
              {status === 'in_progress'
                ? 'It is your turn now!'
                : `Now Serving Token #${liveStatus.currentToken || 0} • ${liveStatus.patientsAhead ?? 0} ahead`}
            </Text>
            <Text style={styles.liveWaitText}>
              {liveStatus.estimatedWaitMinutes > 0 ? `~${liveStatus.estimatedWaitMinutes}m wait` : 'Ready'}
            </Text>
          </View>
          {liveStatus.opdStatus === 'paused' ? (
            <Text style={styles.liveBannerSub}>
              OPD Paused ({liveStatus.opdNote || 'Ward round'}). Est. delay ~{liveStatus.opdDelayMinutes || 30}m — your token is safe.
            </Text>
          ) : liveStatus.opdDelayMinutes > 0 ? (
            <Text style={styles.liveBannerSub}>
              Doctor running ~{liveStatus.opdDelayMinutes} min behind schedule.
            </Text>
          ) : null}
        </View>
      )}

      <View style={styles.copyBox}>
        <Text style={styles.copyTitle}>Booking details you submitted</Text>
        <DetailRow label="Reason of visit" value={reason} />
        <DetailRow label="Appointment type" value={appointmentType} />
        <DetailRow label="Patient name" value={appointment.patientName || appointment.patient?.name || 'Saved in your profile'} />
        <DetailRow label="Contact" value={appointment.patientContact || appointment.patient?.phoneNumber || 'Saved in your profile'} />
      </View>

      <View style={styles.actionFooter}>
        {isActive ? (
          <>
            <TouchableOpacity style={styles.rescheduleBtn} onPress={onReschedule} disabled={busy}>
              <Ionicons name="calendar-outline" size={15} color="#1A237E" />
              <Text style={styles.rescheduleText}>Reschedule</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtn} onPress={onCancel} disabled={busy}>
              {busy ? <ActivityIndicator size="small" color="#DC2626" /> : (
                <>
                  <Ionicons name="close-circle-outline" size={15} color="#DC2626" />
                  <Text style={styles.cancelText}>Cancel</Text>
                </>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity style={styles.followUpBtn} onPress={onFollowUp}>
            <Ionicons name="repeat" size={15} color="#047857" />
            <Text style={styles.followUpText}>Book Follow-up</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

const DetailRow = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.detailRow}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text style={styles.detailValue}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FB' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F5F7FB' },
  loadingText: { marginTop: 12, color: '#64748B', fontWeight: '700' },
  header: {
    paddingTop: 54,
    paddingHorizontal: 22,
    paddingBottom: 30,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { color: '#fff', fontSize: 28, fontWeight: '900', marginTop: 22 },
  headerSub: { color: 'rgba(255,255,255,0.8)', fontSize: 14, lineHeight: 20, marginTop: 6 },
  contentContainer: { padding: 20, paddingBottom: 34 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === 'ios' ? 12 : 8,
    marginBottom: 14,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
  },
  filterScroll: { flexGrow: 0, flexShrink: 0 },
  filterRow: { paddingBottom: 16 },
  timelineTitle: { color: '#0F172A', fontSize: 18, fontWeight: '900', marginBottom: 8 },
  emptyCard: {
    backgroundColor: '#fff',
    borderRadius: 26,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { color: '#0F172A', fontSize: 20, fontWeight: '900', marginTop: 14 },
  emptySub: { color: '#64748B', textAlign: 'center', lineHeight: 20, marginTop: 8 },
  bookButton: { backgroundColor: '#16A34A', paddingHorizontal: 22, paddingVertical: 14, borderRadius: 16, marginTop: 20 },
  bookButtonText: { color: '#fff', fontWeight: '900' },
  appointmentCard: {
    backgroundColor: '#fff',
    borderRadius: 26,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#1E293B',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  doctorIcon: {
    width: 48,
    height: 48,
    borderRadius: 17,
    backgroundColor: '#EEF2FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  doctorName: { color: '#0F172A', fontSize: 17, fontWeight: '900' },
  doctorMeta: { color: '#64748B', fontSize: 12, marginTop: 3 },
  statusPill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
  },
  statusText: { color: '#047857', fontSize: 11, fontWeight: '900', textTransform: 'capitalize' },
  timeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 16,
    backgroundColor: '#F8FAFC',
    padding: 13,
    borderRadius: 16,
  },
  timeText: { color: '#1A237E', fontWeight: '900' },
  copyBox: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  copyTitle: { color: '#0F172A', fontSize: 14, fontWeight: '900', marginBottom: 8 },
  detailRow: { marginTop: 9 },
  detailLabel: { color: '#64748B', fontSize: 12, fontWeight: '800' },
  detailValue: { color: '#0F172A', fontSize: 14, fontWeight: '700', marginTop: 3, lineHeight: 20 },
  actionFooter: { flexDirection: 'row', gap: 10, marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  rescheduleBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#EEF2FF', paddingVertical: 11, borderRadius: 12 },
  rescheduleText: { color: '#1A237E', fontSize: 13, fontWeight: '900' },
  cancelBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#FEF2F2', paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: '#FECACA' },
  cancelText: { color: '#DC2626', fontSize: 13, fontWeight: '900' },
  followUpBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#ECFDF5', paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: '#A7F3D0' },
  followUpText: { color: '#047857', fontSize: 13, fontWeight: '900' },
  liveBanner: { marginTop: 10, backgroundColor: '#ECFDF5', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#A7F3D0' },
  liveBannerPaused: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  liveBannerDelayed: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  liveBannerTitle: { fontSize: 13, fontWeight: '900', color: '#0F172A' },
  liveWaitText: { fontSize: 12, fontWeight: '900', color: '#1A237E' },
  liveBannerSub: { fontSize: 11, color: '#475569', fontWeight: '700', marginTop: 4 },
});
