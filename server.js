const https = require("https");
const http  = require("http");
const crypto = require("crypto");

// ── Razorpay Production Credentials ────────────────────────────────────────
const KEY_ID     = process.env.RAZORPAY_KEY_ID     || "rzp_live_SzvE0fZMvjolkv";
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "84wwD8rSSVB2mml3d7UQfACl";
const SITE_URL   = process.env.SITE_URL            || "https://affluentconsultancy.co.in";
const PORT       = process.env.PORT || 3000;

// ── HTTPS POST helper ───────────────────────────────────────────────────────
function httpsPost(hostname, path, headers, body) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(body, "utf8");
    const req = https.request(
      { hostname, path, method: "POST", headers: { ...headers, "Content-Length": buf.length } },
      (res) => {
        let raw = "";
        res.on("data", c => raw += c);
        res.on("end", () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(raw) }); }
          catch (e) { reject(new Error("Bad JSON: " + raw.substring(0, 300))); }
        });
      }
    );
    req.on("error", reject);
    req.write(buf);
    req.end();
  });
}

// ── Parse POST body ─────────────────────────────────────────────────────────
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => raw += c);
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch (e) { resolve({}); }
    });
    req.on("error", reject);
  });
}

// ── Server ──────────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {

  res.setHeader("Access-Control-Allow-Origin",  "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Content-Type", "application/json");

  if (req.method === "OPTIONS") { res.writeHead(200); res.end(); return; }

  const url = req.url.split("?")[0];

  // Health check
  if (req.method === "GET" && url === "/") {
    res.writeHead(200);
    res.end(JSON.stringify({ status: "Affluent Consultancy .co.in Razorpay Server is running!" }));
    return;
  }

  // ── Create Order endpoint ─────────────────────────────────────────────────
  if (req.method === "POST" && url === "/payment") {
    try {
      const body   = await parseBody(req);
      const amount = parseFloat(body.amount);
      const name   = String(body.name  || "Customer").trim();
      const phone  = String(body.phone || "9999999999").trim();
      const email  = String(body.email || "customer@affluentconsultancy.co.in").trim();

      if (!amount || amount < 1) {
        res.writeHead(400);
        res.end(JSON.stringify({ success: false, error: "Enter a valid amount (minimum ₹1)." }));
        return;
      }

      const amountPaise = Math.round(amount * 100);
      const receiptId   = "ACS" + Date.now() + Math.random().toString(36).substr(2, 4).toUpperCase();

      // Razorpay Create Order API
      const payload = JSON.stringify({
        amount:   amountPaise,
        currency: "INR",
        receipt:  receiptId,
        notes: {
          name:  name,
          phone: phone,
          email: email
        }
      });

      const auth = "Basic " + Buffer.from(KEY_ID + ":" + KEY_SECRET).toString("base64");

      console.log("Creating Razorpay order:", receiptId, "amount:", amount);

      let result;
      try {
        result = await httpsPost(
          "api.razorpay.com",
          "/v1/orders",
          {
            "Content-Type":  "application/json",
            "Authorization": auth
          },
          payload
        );
      } catch (e) {
        console.error("Razorpay error:", e.message);
        res.writeHead(502);
        res.end(JSON.stringify({ success: false, error: "Could not reach payment gateway. Try again." }));
        return;
      }

      console.log("Razorpay response:", JSON.stringify(result.data));

      if (result.data && result.data.id) {
        res.writeHead(200);
        res.end(JSON.stringify({
          success:    true,
          order_id:   result.data.id,
          amount:     amountPaise,
          currency:   "INR",
          key_id:     KEY_ID,
          name:       name,
          phone:      phone,
          email:      email,
          receipt:    receiptId
        }));
        return;
      }

      res.writeHead(502);
      res.end(JSON.stringify({
        success: false,
        error:   result.data?.description || result.data?.error?.description || "Payment gateway error. Please try again.",
        detail:  result.data
      }));

    } catch (err) {
      console.error("Unhandled:", err.message);
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, error: "Server error: " + err.message }));
    }
    return;
  }

  // ── Verify Payment endpoint ───────────────────────────────────────────────
  if (req.method === "POST" && url === "/verify") {
    try {
      const body = await parseBody(req);
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        res.writeHead(400);
        res.end(JSON.stringify({ success: false, error: "Missing payment verification parameters." }));
        return;
      }

      const expectedSignature = crypto
        .createHmac("sha256", KEY_SECRET)
        .update(razorpay_order_id + "|" + razorpay_payment_id)
        .digest("hex");

      if (expectedSignature === razorpay_signature) {
        console.log("Payment verified:", razorpay_payment_id);
        res.writeHead(200);
        res.end(JSON.stringify({ success: true, payment_id: razorpay_payment_id, order_id: razorpay_order_id }));
      } else {
        console.error("Signature mismatch:", razorpay_payment_id);
        res.writeHead(400);
        res.end(JSON.stringify({ success: false, error: "Payment verification failed." }));
      }

    } catch (err) {
      console.error("Verify error:", err.message);
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, error: "Server error: " + err.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, () => {
  console.log("Razorpay payment server running on port " + PORT);
});
