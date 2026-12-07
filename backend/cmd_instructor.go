package main

import (
	"fmt"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/spf13/cobra"
)

// newInstructorCommand creates or updates an instructor account:
//
//	./app instructor nr@cmu.ac.th NR --name "Nirand" --admin
func newInstructorCommand(app core.App) *cobra.Command {
	var name string
	var admin bool

	cmd := &cobra.Command{
		Use:   "instructor <email> <NR|AC|SR>",
		Short: "Create or update an instructor account",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			email := normalizeEmail(args[0])
			code := strings.ToUpper(args[1])
			if !slices.Contains(owners, code) {
				return fmt.Errorf("code must be one of %v", owners)
			}
			if err := app.RunAllMigrations(); err != nil {
				return err
			}

			rec, err := app.FindAuthRecordByEmail("users", email)
			if err != nil {
				col, err := app.FindCollectionByNameOrId("users")
				if err != nil {
					return err
				}
				rec = core.NewRecord(col)
				rec.SetEmail(email)
				rec.SetVerified(true)
				rec.SetRandomPassword()
			} else if rec.GetString("role") == "student" {
				return fmt.Errorf("%s is a student account", email)
			}

			rec.Set("role", "instructor")
			rec.Set("instructor_code", code)
			if cmd.Flags().Changed("admin") {
				rec.Set("is_admin", admin)
			}
			if name != "" {
				rec.Set("name", name)
			}
			if err := app.Save(rec); err != nil {
				return err
			}
			fmt.Printf("instructor %s (%s) saved, admin=%v\n", email, code, rec.GetBool("is_admin"))
			return nil
		},
	}
	cmd.Flags().StringVar(&name, "name", "", "display name")
	cmd.Flags().BoolVar(&admin, "admin", false, "grant (or with --admin=false revoke) admin")
	return cmd
}
