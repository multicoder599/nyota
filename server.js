const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const axios = require('axios');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3050;

// ==================== CORS CONFIG ====================
const ALLOWED_ORIGINS = [
    'https://nyotafund.click',
    'https://www.nyotafund.click',
    'https://nyotafund.pages.dev',
    'http://localhost:3000',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
];

const corsOptions = {
    origin: function (origin, callback) {
        if (!origin) return callback(null, true);
        if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
        console.warn('Blocked by CORS:', origin);
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

app.use(cors(corsOptions));
app.use(express.json());

// ==================== CONFIG ====================
const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY || '';
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL || '';
const CALLBACK_URL = process.env.CALLBACK_URL || 'https://api.nyotafund.click/api/megapay/webhook';

// ==================== IN-MEMORY TRANSACTION STORE ====================
const transactions = new Map();

// Clean up old transactions every 10 minutes
setInterval(() => {
    const now = Date.now();
    for (const [ref, tx] of transactions) {
        if (now - tx.createdAt > 1000 * 60 * 30) { // 30 min expiry
            transactions.delete(ref);
        }
    }
}, 1000 * 60 * 10);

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

        // Store transaction as pending
        transactions.set(ref, {
            ref,
            amount,
            phone: formattedPhone,
            status: 'pending',
            description: description || "NYOTA Fund Payment",
            createdAt: Date.now(),
            megapayResponse: mpResponse.data
        });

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
// CHECK PAYMENT STATUS (for frontend polling)
// ==========================================
app.get('/api/payment/status/:reference', (req, res) => {
    const ref = req.params.reference;
    const tx = transactions.get(ref);

    if (!tx) {
        return res.status(404).json({ success: false, status: 'not_found', message: 'Transaction not found' });
    }

    res.json({
        success: true,
        status: tx.status,
        reference: tx.ref,
        amount: tx.amount,
        receipt: tx.receipt || null,
        message: tx.status === 'success' ? 'Payment confirmed' : 'Awaiting confirmation'
    });
});

// ==========================================
// MEGAPAY WEBHOOK
// ==========================================
app.post('/api/megapay/webhook', async (req, res) => {
    res.status(200).send("OK");

    const data = req.body;
    console.log("🔔 MegaPay Webhook received:", JSON.stringify(data));

    try {
        var responseCode = data.ResponseCode;
        if (responseCode === undefined) responseCode = data.ResultCode;
        if (responseCode === undefined) responseCode = data.responseCode;
        if (responseCode === undefined) responseCode = data.resultCode;
        if (responseCode === undefined) responseCode = data.status;

        var isSuccess = responseCode == 0 || responseCode === "0" || responseCode === "Success" || responseCode === "success";

        if (!isSuccess) {
            console.log("⛔ Payment not successful. Code:", responseCode);
            // Try to mark transaction as failed if we can find it
            const ref = data.reference || data.CheckoutRequestID;
            if (ref && transactions.has(ref)) {
                transactions.get(ref).status = 'failed';
            }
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

        // Find transaction by reference or CheckoutRequestID
        const ref = data.reference || data.CheckoutRequestID;
        let tx = transactions.get(ref);

        if (!tx) {
            // Fallback: try to find by CheckoutRequestID stored in megapayResponse
            for (const [key, val] of transactions) {
                if (val.megapayResponse && val.megapayResponse.CheckoutRequestID === data.CheckoutRequestID) {
                    tx = val;
                    break;
                }
            }
        }

        if (tx) {
            tx.status = 'success';
            tx.receipt = receipt;
            tx.paidAt = Date.now();
            console.log("✅ Transaction marked success:", ref, "Receipt:", receipt);
        } else {
            console.log("⚠️ Transaction not found in memory for ref:", ref);
        }

    } catch (err) {
        console.error("❌ Webhook Error:", err);
    }
});

// ==================== START ====================
app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚀 NYOTA Fund Backend running on port ${PORT}`);
    console.log(`💳 MegaPay Webhook: ${CALLBACK_URL}`);
    console.log(`🌐 CORS allowed for: ${ALLOWED_ORIGINS.join(', ')}\n`);
});