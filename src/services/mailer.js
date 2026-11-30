import nodemailer from 'nodemailer';

let cachedTransporter;

function getTransporter() {
    if (cachedTransporter) return cachedTransporter;

    const {
        SMTP_HOST,
        SMTP_PORT = '587',
        SMTP_USER,
        SMTP_PASSWORD,
        SMTP_FROM,
    } = process.env;

    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) {
        return null;
    }

    cachedTransporter = nodemailer.createTransport({
        host: SMTP_HOST,
        port: Number(SMTP_PORT),
        secure: Number(SMTP_PORT) === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    });

    return cachedTransporter;
}

export async function sendEmail({ to, subject, text, html }) {
    const transporter = getTransporter();
    if (!transporter || !to) return false;

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM,
            to,
            subject,
            text,
            html,
        });
        return true;
    } catch (error) {
        console.error('Email delivery failed:', error.message);
        return false;
    }
}

export function buildEmailVerificationMessage({ name, verificationUrl }) {
    return {
        subject: 'Verify your Rencala notification email',
        text: `Hi ${name},\n\nVerify this address for Rencala notifications by opening:\n${verificationUrl}\n\nThis link expires in 30 minutes. If you did not request this, ignore this email.`,
        html: `<p>Hi ${escapeHtml(name)},</p><p>Verify this address for Rencala notifications:</p><p><a href="${escapeHtml(verificationUrl)}">Verify notification email</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>`,
    };
}

export async function notifyFriendRequest(user, friend) {
    if (!user?.email_notifications_enabled || !user.notification_email_verified_at || !user.notification_email) return false;
    return sendEmail({
        to: user.notification_email,
        subject: 'You have a new Rencala friend request',
        text: `${friend.name} sent you a friend request on Rencala. Sign in to review it.`,
        html: `<p><strong>${escapeHtml(friend.name)}</strong> sent you a friend request on Rencala.</p><p>Sign in to review it.</p>`,
    });
}

export async function notifyNewMessage(user, sender, preview) {
    if (!user?.email_notifications_enabled || !user.notification_email_verified_at || !user.notification_email) return false;
    return sendEmail({
        to: user.notification_email,
        subject: `New message from ${sender.name} on Rencala`,
        text: `${sender.name} sent you a message: ${preview}\n\nSign in to Rencala to reply.`,
        html: `<p><strong>${escapeHtml(sender.name)}</strong> sent you a message:</p><blockquote>${escapeHtml(preview)}</blockquote><p>Sign in to Rencala to reply.</p>`,
    });
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
}
