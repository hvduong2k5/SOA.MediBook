import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import type { QueueTicket } from '@/api/types';

export function useTicketLocation(ticket?: QueueTicket | null) {
  const branchId = ticket?.branchId;
  const doctorId = ticket?.doctorId;
  const rooms = useQuery({
    queryKey: ['catalog', 'rooms', 'ticket', branchId],
    queryFn: () => catalogApi.listRooms({ branchId }),
    enabled: Boolean(ticket?.roomId && !ticket.roomName),
  });
  const doctor = useQuery({
    queryKey: ['catalog', 'doctor', doctorId],
    queryFn: () => catalogApi.getDoctor(doctorId!),
    enabled: Boolean(doctorId && !ticket?.doctorName),
  });
  return {
    roomName: ticket?.roomName ?? rooms.data?.items.find((room) => room.roomId === ticket?.roomId)?.roomName,
    doctorName: ticket?.doctorName ?? doctor.data?.data.fullName,
    loading: rooms.isLoading || doctor.isLoading,
  };
}
