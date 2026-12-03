package app

import "testing"

func TestCloudAgentImageParametersWithSingleCount(t *testing.T) {
	cases := []struct {
		raw  string
		want string
	}{
		{"", ""},
		{`{"seed":42}`, `{"seed":42}`},
		{`{"count":2,"seed":42}`, `{"count":1,"seed":42}`},
		{`{"count":3}`, `{"count":1}`},
		{`not-json`, `not-json`},
		{`[]`, `[]`},
	}
	for _, item := range cases {
		if got := cloudAgentImageParametersWithSingleCount(item.raw); got != item.want {
			t.Errorf("cloudAgentImageParametersWithSingleCount(%q) = %q, want %q", item.raw, got, item.want)
		}
	}
}
