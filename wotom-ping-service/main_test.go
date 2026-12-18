package main

import (
	"net"
	"testing"
)

func TestParseNetworksAndAllowlist(t *testing.T) {
	networks, err := parseNetworks("10.8.1.53/32, 10.222.33.0/24")
	if err != nil { t.Fatal(err) }
	s := &service{networks: networks}
	for _, test := range []struct { ip string; allowed bool }{
		{"10.8.1.53", true}, {"10.222.33.178", true}, {"10.8.1.54", false}, {"8.8.8.8", false},
	} {
		if got := s.allowed(net.ParseIP(test.ip)); got != test.allowed { t.Errorf("allowed(%s) = %v, want %v", test.ip, got, test.allowed) }
	}
}

func TestParseNetworksRejectsInvalidCIDR(t *testing.T) {
	if _, err := parseNetworks("not-a-cidr"); err == nil { t.Fatal("expected invalid CIDR to fail") }
}
