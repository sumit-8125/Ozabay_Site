import mongoose from "mongoose";
import config from "./config.js";

let connectionPromise;

const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = mongoose
    .connect(config.MONGO_URI, {
      maxPoolSize: 10,
      minPoolSize: 0,
      maxIdleTimeMS: 30000,
      serverSelectionTimeoutMS: 10000,
    })
    .then(() => {
      console.log("MongoDB connected successfully");
      return mongoose.connection;
    })
    .catch((error) => {
      connectionPromise = undefined;
      console.error("Error connecting to MongoDB:", error.message);
      throw error;
    });

  try {
    return await connectionPromise;
  } finally {
    connectionPromise = undefined;
  }
};

export default connectDB;
