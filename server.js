
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
require("dotenv").config();

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const MONGO_URI = process.env.MONGO_URI || "";

app.use(cors());
app.use(express.json());

function cleanText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function toSearchKey(value) {
  return cleanText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đ]/g, "d");
}

const ADDRESS_ALIASES = {
  "hn": "ha noi",
  "hanoi": "ha noi",
  "ha noi": "ha noi",
  "hcm": "ho chi minh",
  "tphcm": "ho chi minh",
  "tp hcm": "ho chi minh",
  "tp ho chi minh": "ho chi minh",
  "sai gon": "ho chi minh",
  "sg": "ho chi minh",
  "thanh hoa": "thanh hoa"
};

function normalizeAddress(value) {
  return cleanText(value);
}

function toAddressSearchKey(value) {
  const key = toSearchKey(value).replace(/[.,]/g, "");
  return ADDRESS_ALIASES[key] || key;
}

function getSearchKeys(value) {
  const key = toSearchKey(value);
  const addressKey = key.replace(/[.,]/g, "");
  const alias = ADDRESS_ALIASES[addressKey];

  return [...new Set([key, addressKey, alias].filter(Boolean))];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeInput(input) {
  const result = {};

  for (const field of ["name", "age", "email", "address"]) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      result[field] = input[field];
    }
  }

  if (result.name !== undefined) {
    result.name = cleanText(result.name);
  }

  if (result.email !== undefined) {
    result.email = cleanText(result.email).toLowerCase();
  }

  if (result.address !== undefined) {
    result.address = normalizeAddress(result.address);
  }

  if (result.age !== undefined && cleanText(result.age) !== "") {
    result.age = Number(result.age);
  }

  return result;
}

function validatePayload(data) {
  const errors = [];

  if (data.name !== undefined &&
      (typeof data.name !== "string" || data.name.length < 2)) {
    errors.push("Tên phải có ít nhất 2 ký tự");
  }

  if (data.age !== undefined &&
      (cleanText(data.age) === "" ||
       !Number.isInteger(data.age) ||
       data.age < 0)) {
    errors.push("Tuổi phải là số nguyên >= 0");
  }

  if (data.email !== undefined &&
      (typeof data.email !== "string" ||
       !/^\S+@\S+\.\S+$/.test(data.email))) {
    errors.push("Email không hợp lệ");
  }

  return errors;
}

const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, "Tên không được để trống"],
    minlength: [2, "Tên phải có ít nhất 2 ký tự"],
    trim: true
  },
  age: {
    type: Number,
    required: [true, "Tuổi không được để trống"],
    min: [0, "Tuổi phải >= 0"],
    validate: {
      validator: Number.isInteger,
      message: "Tuổi phải là số nguyên"
    }
  },
  email: {
    type: String,
    required: [true, "Email không được để trống"],
    lowercase: true,
    trim: true,
    unique: true,
    match: [/^\S+@\S+\.\S+$/, "Email không hợp lệ"]
  },
  address: {
    type: String,
    default: "",
    trim: true
  },
  nameSearch: {
    type: String,
    select: false
  },
  emailSearch: {
    type: String,
    select: false
  },
  addressSearch: {
    type: String,
    select: false
  }
}, { timestamps: true });

UserSchema.pre("validate", function () {
  this.name = cleanText(this.name);
  this.email = cleanText(this.email).toLowerCase();
  this.address = normalizeAddress(this.address);

  this.nameSearch = toSearchKey(this.name);
  this.emailSearch = toSearchKey(this.email);
  this.addressSearch = toAddressSearchKey(this.address);
});

const User = mongoose.model("User", UserSchema);

app.get("/api/users", async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(10, Math.max(1, parseInt(req.query.limit, 10) || 5));
    const search = cleanText(req.query.search || "");

    const filter = {};

    if (search) {
      const keys = getSearchKeys(search);
      const conditions = [];

      for (const key of keys) {
        const regex = new RegExp(escapeRegex(key), "i");

        conditions.push(
          { nameSearch: regex },
          { emailSearch: regex },
          { addressSearch: regex }
        );
      }

      filter.$or = conditions;
    }

    const [users, total] = await Promise.all([
      User.find(filter)
        .select("-nameSearch -emailSearch -addressSearch")
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      User.countDocuments(filter)
    ]);

    res.json({
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data: users
    });
  } catch (err) {
    res.status(500).json({
      error: "Không thể lấy danh sách người dùng",
      detail: err.message
    });
  }
});

app.post("/api/users", async (req, res) => {
  try {
    const data = normalizeInput(req.body);
    const errors = validatePayload(data);

    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join(". ") });
    }

    const user = await User.create(data);

    res.status(201).json({
      message: "Thêm người dùng thành công",
      data: user
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ error: "Email đã tồn tại" });
    }

    res.status(400).json({ error: err.message });
  }
});

app.put("/api/users/:id", async (req, res) => {
  try {
    const id = req.params.id;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "ID người dùng không hợp lệ" });
    }

    const data = normalizeInput(req.body);
    const errors = validatePayload(data);

    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join(". ") });
    }

    const update = { ...data };

    if (update.name !== undefined) {
      update.nameSearch = toSearchKey(update.name);
    }

    if (update.email !== undefined) {
      update.emailSearch = toSearchKey(update.email);
    }

    if (update.address !== undefined) {
      update.addressSearch = toAddressSearchKey(update.address);
    }

    const user = await User.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true, runValidators: true }
    ).select("-nameSearch -emailSearch -addressSearch");

    if (!user) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }

    res.json({
      message: "Cập nhật người dùng thành công",
      data: user
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ error: "Email đã tồn tại" });
    }

    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/users/:id", async (req, res) => {
  try {
    const id = req.params.id;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "ID người dùng không hợp lệ" });
    }

    const user = await User.findByIdAndDelete(id);

    if (!user) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }

    res.json({ message: "Xóa người dùng thành công" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/", (req, res) => {
  res.json({ message: "User CRUD API đang chạy", users: "/api/users", health: "/api/health" });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    database: mongoose.connection.readyState === 1
      ? "connected"
      : "disconnected"
  });
});

async function updateSearchFields() {
  const users = await User.find({})
    .select("+nameSearch +emailSearch +addressSearch");

  const operations = users.map(user => ({
    updateOne: {
      filter: { _id: user._id },
      update: {
        $set: {
          nameSearch: toSearchKey(user.name),
          emailSearch: toSearchKey(user.email),
          addressSearch: toAddressSearchKey(user.address)
        }
      }
    }
  }));

  if (operations.length > 0) {
    await User.collection.bulkWrite(operations);
  }

  console.log(
    `Đã cập nhật dữ liệu tìm kiếm cho ${users.length} người dùng.`
  );
}

async function startServer() {
  if (!MONGO_URI.trim()) {
    console.error("Thiếu MONGO_URI. Hãy kiểm tra file .env.");
    process.exit(1);
  }

  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB");

    await updateSearchFields();

    app.listen(PORT, () => {
      console.log(`Server running at http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("Server Error:", err.message);
    process.exit(1);
  }
}

startServer();
