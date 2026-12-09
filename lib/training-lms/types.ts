export type TrainingModuleStatus = "draft" | "published" | "archived";

export type TrainingCategoryRow = {
  id: string;
  slug: string;
  label: string;
  sort_order: number;
  is_default: boolean;
};

export type TrainingModuleRow = {
  id: string;
  category_id: string | null;
  slug: string;
  title: string;
  summary: string | null;
  duration_seconds: number;
  min_watch_ratio: number;
  video_storage_path: string | null;
  video_mime_type: string | null;
  poster_storage_path: string | null;
  status: TrainingModuleStatus;
  required: boolean;
  sort_order: number;
  target_roles: string[];
  target_departments: string[];
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TrainingSessionRow = {
  id: string;
  admin_user_id: string;
  module_id: string;
  started_at: string;
  updated_at: string;
  max_verified_position_seconds: number;
  last_checkpoint_at: string | null;
  last_checkpoint_position_seconds: number;
  checkpoint_count: number;
  playing_checkpoint_count: number;
  module_content_anchor: string;
  completed_at: string | null;
};

export type TrainingCompletionRow = {
  id: string;
  admin_user_id: string;
  module_id: string;
  session_id: string | null;
  verified_position_seconds: number;
  completed_at: string;
};