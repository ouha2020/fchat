import type {
  ScheduleItemType,
  ScheduleVisibility,
} from "@/types/schedule";

export type KeeperRequestType = ScheduleItemType;

export type KeeperRequestVisibility = ScheduleVisibility;

export interface CreateKeeperRequestInput {
  request_text: string;
  request_type: KeeperRequestType;
  assignee_member_id: string;
  visibility: KeeperRequestVisibility;
  starts_at: string;
  remind_at?: string | null;
  note?: string | null;
}

export interface CreateKeeperRequestResult {
  request_id: string;
  schedule_item_id: string;
  message_id: string;
}
