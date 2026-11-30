import axios from 'axios';

const configuredBaseUrl = import.meta.env.VITE_API_BASE_URL;
const API_BASE_URL = configuredBaseUrl === undefined ? 'http://localhost:5000' : configuredBaseUrl.replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  timeout: 45000, // 45s timeout to handle free-tier cold starts gracefully
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('shortie.accessToken');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Handle 401 Unauthorized for authenticated calls (not login/register/refresh itself)
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/')
    ) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const refreshToken = localStorage.getItem('shortie.refreshToken');
      if (!refreshToken) {
        clearTokens();
        window.dispatchEvent(new CustomEvent('shortie:auth-expired', { detail: 'Session expired. Please log in again.' }));
        return Promise.reject(error);
      }

      try {
        const { data } = await axios.post(`${API_BASE_URL}/api/auth/refresh`, { refreshToken });
        setTokens(data);
        api.defaults.headers.common.Authorization = `Bearer ${data.accessToken}`;
        originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
        processQueue(null, data.accessToken);
        return api(originalRequest);
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        clearTokens();
        window.dispatchEvent(new CustomEvent('shortie:auth-expired', { detail: 'Session expired. Please log in again.' }));
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export const setTokens = ({ accessToken, refreshToken }) => {
  localStorage.setItem('shortie.accessToken', accessToken);
  localStorage.setItem('shortie.refreshToken', refreshToken);
};

export const clearTokens = () => {
  localStorage.removeItem('shortie.accessToken');
  localStorage.removeItem('shortie.refreshToken');
};
