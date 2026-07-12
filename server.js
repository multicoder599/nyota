const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const axios = require('axios');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3050;

// ==================== MIDDLEWARE ====================
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==================== CONFIG ====================
const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY || '';
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL || '';
const APP_URL = process.env.APP_URL || 'https://nyotafund.click';
const CALLBACK_URL = process.env.CALLBACK_URL || 'https://nyotafund.click/api/megapay/webhook';

// ==================== HELPERS ====================
function normalizePhone(raw) {
    let p = raw.replace(/\D/g, '');
    if (p.startsWith('0')) p = '254' + p.slice(1);
    if (p.length === 9 && (p.startsWith('7') || p.startsWith('1'))) p = '254' + p;
    if (p.length === 10 && (p.startsWith('07') || p.startsWith('01'))) p = '254' + p.slice(1);
    if (!p.startsWith('254')) p = '254' + p;
    return p;
}

// ==================== ROUTES ====================

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', provider: 'megapay', timestamp: new Date().toISOString() });
});

// ==========================================
// PAYMENT: INITIATE STK PUSH (MegaPay)
// ==========================================
app.post('/api/payment/initiate', async (req, res) => {
    try {
        const { amount, phone_number, description, reference } = req.body;

        if (!amount || amount < 10) {
            return res.status(400).json({ success: false, message: 'Minimum amount is 10 KES.' });
        }
        if (!phone_number) {
            return res.status(400).json({ success: false, message: 'Phone number is required.' });
        }

        const formattedPhone = normalizePhone(phone_number);
        const ref = reference || "NYOTA" + Date.now();

        const payload = {
            api_key: MEGAPAY_API_KEY,
            email: MEGAPAY_EMAIL,
            amount: amount,
            msisdn: formattedPhone,
            callback_url: CALLBACK_URL,
            description: description || "NYOTA Fund Payment",
            reference: ref
        };

        console.log("📤 MegaPay STK Request:", payload);

        const mpResponse = await axios.post(
            'https://megapay.co.ke/backend/v1/initiatestk',
            payload,
            { timeout: 15000 }
        );

        console.log("📥 MegaPay STK Response:", mpResponse.data);

        res.status(200).json({
            success: true,
            message: "STK Push Sent! Check your phone.",
            reference: ref,
            provider: 'megapay',
            data: mpResponse.data
        });

    } catch (error) {
        console.error("Payment initiation error:", error.message);
        res.status(500).json({
            success: false,
            message: "Payment Gateway Error. Please try again."
        });
    }
});

// ==========================================
// MEGAPAY WEBHOOK
// ==========================================
app.post('/api/megapay/webhook', async (req, res) => {
    res.status(200).send("OK");

    const data = req.body;
    console.log("🔔 MegaPay Webhook received:", JSON.stringify(data));

    try {
        // Extract response code from various possible field names
        var responseCode = data.ResponseCode;
        if (responseCode === undefined) responseCode = data.ResultCode;
        if (responseCode === undefined) responseCode = data.responseCode;
        if (responseCode === undefined) responseCode = data.resultCode;
        if (responseCode === undefined) responseCode = data.status;

        var isSuccess = responseCode == 0 || responseCode === "0" || responseCode === "Success" || responseCode === "success";

        if (!isSuccess) {
            console.log("⛔ Payment not successful. Code:", responseCode);
            return;
        }

        var amount = parseFloat(data.TransactionAmount || data.amount || data.Amount || data.transactionAmount);
        if (isNaN(amount) || amount <= 0) {
            console.error("❌ Invalid amount:", data);
            return;
        }

        var receipt = data.TransactionReceipt || data.MpesaReceiptNumber || data.receipt || data.transactionId || data.reference || ("MPESA-" + Date.now());
        var rawPhone = data.Msisdn || data.phone || data.PhoneNumber || data.msisdn || data.phoneNumber;

        if (!rawPhone) {
            console.error("❌ No phone in webhook");
            return;
        }

        rawPhone = rawPhone.toString();
        var phone0 = rawPhone.startsWith('254') ? '0' + rawPhone.substring(3) : rawPhone;
        var phone254 = rawPhone.startsWith('0') ? '254' + rawPhone.substring(1) : rawPhone;

        console.log("✅ Payment confirmed:", { receipt, amount, phone: phone0 });

        // TODO: Add your DB logic here (User.findOne, Transaction.create, etc.)
        // Example:
        // const user = await User.findOne({ $or: [{ phone: phone0 }, { phone: phone254 }] });
        // if (!user) { console.error("User not found:", phone0); return; }
        // user.balance += amount;
        // await user.save();

    } catch (err) {
        console.error("❌ Webhook Error:", err);
    }
});

// Serve frontend (SPA fallback)
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ==================== START ====================
app.listen(PORT, () => {
    console.log(`\n🚀 NYOTA Fund Backend running on port ${PORT}`);
    console.log(`💳 MegaPay Webhook: ${CALLBACK_URL}`);
    console.log(`🔗 API Base: ${APP_URL}/api\n`);
});