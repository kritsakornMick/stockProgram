// The notification bell (docs/phase-3 B5). Staff see staff notifications, a customer sees the
// notifications of its own customer; row-level security decides, nothing is filtered here.

export type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  createdAt: string;
  isRead: boolean;
  productId: string | null;
  sku: string | null;
};

export type NotificationsData = {
  unread: number;
  items: NotificationItem[];
};
