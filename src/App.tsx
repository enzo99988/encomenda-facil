/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AuthGate } from "./components/AuthGate";
import EncomendaApp from "./components/EncomendaApp";

export default function App() {
  return (
    <AuthGate>
      {({ userEmail, onSignOut }) => (
        <EncomendaApp authenticatedEmail={userEmail} onSignOut={onSignOut} />
      )}
    </AuthGate>
  );
}
