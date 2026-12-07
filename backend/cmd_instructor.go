package main

import (
	"bufio"
	"fmt"
	"os"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/spf13/cobra"
)

// newInstructorCommand creates or updates an instructor account:
//
//	./app instructor nr@cmu.ac.th NR --name "Nirand" --admin --password 'secret123'
//	echo 'secret123' | ./app instructor nr@cmu.ac.th NR --password -
//
// Without --password a new account gets a random password (login by
// one-time code) and an existing account keeps its password.
func newInstructorCommand(app core.App) *cobra.Command {
	var name, password string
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

			setPassword := cmd.Flags().Changed("password")
			if setPassword {
				if password == "-" {
					line, err := bufio.NewReader(os.Stdin).ReadString('\n')
					if err != nil && line == "" {
						return fmt.Errorf("reading password from stdin: %w", err)
					}
					password = strings.TrimRight(line, "\r\n")
				}
				// same limits as POST /api/me/password (bcrypt uses at most 72 bytes)
				if len([]rune(password)) < 8 || len(password) > 71 {
					return fmt.Errorf("password must be 8-71 characters")
				}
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
			if setPassword {
				rec.SetPassword(password)
				rec.Set("password_set", true)
			}
			if err := app.Save(rec); err != nil {
				return err
			}
			fmt.Printf("instructor %s (%s) saved, admin=%v, password_set=%v\n",
				email, code, rec.GetBool("is_admin"), rec.GetBool("password_set"))
			return nil
		},
	}
	cmd.Flags().StringVar(&name, "name", "", "display name")
	cmd.Flags().BoolVar(&admin, "admin", false, "grant (or with --admin=false revoke) admin")
	cmd.Flags().StringVar(&password, "password", "", `set the login password (8-71 chars); "-" reads one line from stdin`)
	return cmd
}
