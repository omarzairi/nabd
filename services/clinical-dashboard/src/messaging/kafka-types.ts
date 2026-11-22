/** Library-independent view of Kafka records (the Kafka client adapter converts to and from these). */

/** Record consumed from a topic (headers decoded as UTF-8 strings). */
export interface RawMessage {
  topic: string;
  partition: number;
  offset: string;
  key: string | null;
  value: Buffer | null;
  headers: Record<string, string>;
}

/** Record to produce. */
export interface OutboundRecord {
  topic: string;
  key: string | null;
  value: Buffer;
  headers: Record<string, string>;
}

/** Producer port shared by the command publisher and the Dead Letter Channel. */
export interface RecordSender {
  send(record: OutboundRecord): Promise<void>;
}
