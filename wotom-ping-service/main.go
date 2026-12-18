package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

type pingRequest struct { IP string `json:"ip"` }
type pingResponse struct {
	IP string `json:"ip"`
	OK bool `json:"ok"`
	LatencyMS *float64 `json:"latencyMs"`
}
type service struct {
	token string
	origin string
	networks []*net.IPNet
	semaphore chan struct{}
}

var latencyPattern = regexp.MustCompile(`time[=<]([0-9]+(?:\.[0-9]+)?)\s*ms`)

func parseNetworks(raw string) ([]*net.IPNet, error) {
	parts := strings.Split(raw, ",")
	networks := make([]*net.IPNet, 0, len(parts))
	for _, part := range parts {
		_, network, err := net.ParseCIDR(strings.TrimSpace(part))
		if err != nil { return nil, fmt.Errorf("invalid PING_ALLOWED_CIDRS entry %q", part) }
		networks = append(networks, network)
	}
	if len(networks) == 0 { return nil, errors.New("PING_ALLOWED_CIDRS must not be empty") }
	return networks, nil
}

func (s *service) allowed(ip net.IP) bool {
	for _, network := range s.networks { if network.Contains(ip) { return true } }
	return false
}

func (s *service) cors(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin != "" && origin != s.origin { http.Error(w, "origin not allowed", http.StatusForbidden); return false }
	if origin != "" {
		w.Header().Set("Access-Control-Allow-Origin", s.origin)
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	}
	if r.Method == http.MethodOptions { w.WriteHeader(http.StatusNoContent); return false }
	return true
}

func (s *service) handlePing(w http.ResponseWriter, r *http.Request) {
	if !s.cors(w, r) { return }
	if r.Method != http.MethodPost { http.Error(w, "method not allowed", http.StatusMethodNotAllowed); return }
	provided := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if len(provided) != len(s.token) || subtle.ConstantTimeCompare([]byte(provided), []byte(s.token)) != 1 {
		http.Error(w, "unauthorized", http.StatusUnauthorized); return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	defer r.Body.Close()
	var input pingRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil { http.Error(w, "invalid request", http.StatusBadRequest); return }
	ip := net.ParseIP(input.IP)
	if ip == nil || !s.allowed(ip) { http.Error(w, "target not allowed", http.StatusForbidden); return }
	select {
	case s.semaphore <- struct{}{}: defer func() { <-s.semaphore }()
	default: http.Error(w, "too many concurrent probes", http.StatusTooManyRequests); return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	// One ICMP request per HTTP request. Client disconnect/cancel terminates ping.
	output, err := exec.CommandContext(ctx, "ping", "-n", "-c", "1", "-W", "2", ip.String()).CombinedOutput()
	if r.Context().Err() != nil { return }
	response := pingResponse{IP: ip.String()}
	if err == nil {
		if match := latencyPattern.FindSubmatch(output); len(match) == 2 {
			var value float64
			if _, parseErr := fmt.Sscanf(string(match[1]), "%f", &value); parseErr == nil { response.OK = true; response.LatencyMS = &value }
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(response)
}

func main() {
	token := os.Getenv("PING_TOKEN")
	origin := strings.TrimRight(os.Getenv("ALLOWED_ORIGIN"), "/")
	cidrs := os.Getenv("PING_ALLOWED_CIDRS")
	listenAddr := os.Getenv("LISTEN_ADDR")
	if listenAddr == "" {
		listenAddr = ":8080"
	}
	if len(token) < 32 || origin == "" || cidrs == "" {
		fmt.Fprintln(os.Stderr, "set PING_TOKEN (32+ chars), ALLOWED_ORIGIN, and PING_ALLOWED_CIDRS")
		os.Exit(1)
	}
	if !strings.HasPrefix(origin, "https://") { fmt.Fprintln(os.Stderr, "ALLOWED_ORIGIN must use HTTPS"); os.Exit(1) }
	networks, err := parseNetworks(cidrs)
	if err != nil { fmt.Fprintln(os.Stderr, err); os.Exit(1) }
	s := &service{token: token, origin: origin, networks: networks, semaphore: make(chan struct{}, 4)}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ping", s.handlePing)
	server := &http.Server{Addr: listenAddr, Handler: mux, ReadHeaderTimeout: 5*time.Second, ReadTimeout: 5*time.Second, WriteTimeout: 5*time.Second, IdleTimeout: 30*time.Second}
	fmt.Printf("ping service listening on %s\n", listenAddr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) { fmt.Fprintln(os.Stderr, err); os.Exit(1) }
}
