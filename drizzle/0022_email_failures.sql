-- Record terminal transitions only. No addresses, user IDs, message IDs or content.
-- Existing terminal rows have no reliable failure time and are not backfilled.
CREATE TABLE email_failures (
 failed_at INTEGER NOT NULL,
 channel TEXT NOT NULL,
 reason TEXT NOT NULL
);
CREATE INDEX email_failures_time ON email_failures(failed_at);

-- Count player events at the queue, including expiry before a batch exists.
CREATE TRIGGER player_email_failure AFTER UPDATE OF status ON notification_email_queue
WHEN OLD.status='pending' AND NEW.status IN
 ('expired','uncertain-expired','retry-exhausted','provider-configuration-error','provider-rejected')
BEGIN
 INSERT INTO email_failures(failed_at,channel,reason) VALUES(unixepoch()*1000,'player',NEW.status);
END;

CREATE TRIGGER bug_email_failure AFTER UPDATE OF status ON bug_report_email
WHEN OLD.status='pending' AND NEW.status IN
 ('expired','uncertain-expired','retry-exhausted','provider-configuration-error','provider-rejected')
BEGIN
 INSERT INTO email_failures(failed_at,channel,reason) VALUES(unixepoch()*1000,'bug',NEW.status);
END;

CREATE TRIGGER operational_email_failure AFTER UPDATE OF status ON operational_email
WHEN OLD.status='pending' AND NEW.status IN
 ('expired','uncertain-expired','retry-exhausted','provider-configuration-error','provider-rejected','recipient-changed')
BEGIN
 INSERT INTO email_failures(failed_at,channel,reason) VALUES(unixepoch()*1000,'operational',NEW.status);
END;
